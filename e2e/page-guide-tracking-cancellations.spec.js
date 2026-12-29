// The "?" guide on Undelivered Tracking, Duplicate Tracking and Order Cancellations
// (docs/context/page-guide.md), and the fixes the scenario QA asked for. Pure rules first, then
// a browser pass on each page. The browser tests answer the list calls themselves, so they do
// not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { UNDELIVERED_HELP, undeliveredHelpKey, undeliveredTour } from '../src/lib/help/undelivered.js';
import { DUP_TRACKING_HELP, dupTrackingHelpKey, dupTrackingTour } from '../src/lib/help/dupTracking.js';
import { CANCELLATIONS_HELP, cancellationsHelpKey, cancellationsTour } from '../src/lib/help/cancellations.js';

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
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('undelivered guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, all: 5, shown: 5, picked: 5, view: 'open' };
  expect(undeliveredHelpKey({})).toBe('loading');
  expect(undeliveredHelpKey({ error: true })).toBe('load_error');
  // What is being done wins over what the list says.
  expect(undeliveredHelpKey({ ...list, rechecking: true, error: true, capped: true })).toBe('rechecking');
  expect(undeliveredHelpKey({ ...list, error: true, view: 'marked', capped: true })).toBe('error');
  expect(undeliveredHelpKey({ ...list, view: 'marked', marked: 2, capped: true, rechecked: true })).toBe('marked');
  expect(undeliveredHelpKey({ ...list, view: 'marked', marked: 0 })).toBe('marked_empty');
  // The exact reason the list is empty.
  expect(undeliveredHelpKey({ ...list, all: 0, shown: 0, q: true, skip: true })).toBe('empty');
  expect(undeliveredHelpKey({ ...list, shown: 0, q: true, skip: true, source: true })).toBe('empty_search');
  expect(undeliveredHelpKey({ ...list, shown: 0, skip: true, source: true })).toBe('empty_skip');
  expect(undeliveredHelpKey({ ...list, shown: 0, source: true, capped: true })).toBe('empty_source');
  expect(undeliveredHelpKey({ ...list, capped: true, rechecked: true, picked: 0 })).toBe('capped');
  expect(undeliveredHelpKey({ ...list, rechecked: true, picked: 0 })).toBe('rechecked');
  expect(undeliveredHelpKey({ ...list, picked: 0 })).toBe('none_ticked');
  expect(undeliveredHelpKey(list)).toBe('ready');
});

test('duplicate tracking guide: the key follows the screen and the reader', () => {
  const list = { loaded: true, rows: 3, open: 2, status: 'open' };
  expect(dupTrackingHelpKey({})).toBe('loading');
  expect(dupTrackingHelpKey({ error: true })).toBe('load_error');
  expect(dupTrackingHelpKey({ ...list, error: true, focusGone: true })).toBe('error');
  expect(dupTrackingHelpKey({ ...list, rows: 0, focusGone: true, q: true })).toBe('focus_gone');
  expect(dupTrackingHelpKey({ ...list, rows: 0, q: true, supplier: true })).toBe('empty_search');
  expect(dupTrackingHelpKey({ ...list, rows: 0, supplier: true })).toBe('empty_supplier');
  for (const [status, key] of [['open', 'empty_open'], ['handled', 'empty_handled'], ['all', 'empty_all']])
    expect(dupTrackingHelpKey({ loaded: true, rows: 0, status })).toBe(key);
  expect(dupTrackingHelpKey({ ...list, capped: true, isAdmin: true })).toBe('capped');
  // Only an admin gets the text about “Close…”.
  expect(dupTrackingHelpKey({ ...list, isAdmin: true })).toBe('to_close');
  expect(dupTrackingHelpKey(list)).toBe('waiting');
  expect(dupTrackingHelpKey({ ...list, open: 0, status: 'handled', isAdmin: true })).toBe('handled');
  expect(JSON.stringify(DUP_TRACKING_HELP.waiting)).not.toContain('Close…');
});

test('cancellations guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, all: 4, rows: 4, toMark: 2 };
  expect(cancellationsHelpKey({})).toBe('loading');
  expect(cancellationsHelpKey({ error: true })).toBe('load_error');
  // An open edit wins over everything the list says.
  expect(cancellationsHelpKey({ ...list, editing: true, error: true, missing: 1, capped: true })).toBe('editing');
  expect(cancellationsHelpKey({ ...list, editing: true, rowFailed: true })).toBe('edit_error');
  expect(cancellationsHelpKey({ ...list, rowFailed: true, error: true })).toBe('row_error');
  expect(cancellationsHelpKey({ ...list, error: true, missing: 1 })).toBe('error');
  expect(cancellationsHelpKey({ loaded: true, all: 0, rows: 0, q: true, filtered: true })).toBe('empty');
  expect(cancellationsHelpKey({ ...list, rows: 0, q: true, filtered: true })).toBe('empty_search');
  expect(cancellationsHelpKey({ ...list, rows: 0, filtered: true })).toBe('empty_filters');
  expect(cancellationsHelpKey({ ...list, capped: true, missing: 1 })).toBe('capped');
  expect(cancellationsHelpKey({ ...list, missing: 1 })).toBe('missing');
  expect(cancellationsHelpKey({ ...list, toMark: 0 })).toBe('all_sent');
  expect(cancellationsHelpKey(list)).toBe('ready');
});

test('the three guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(UNDELIVERED_HELP, undeliveredTour);
  checkTexts(DUP_TRACKING_HELP, dupTrackingTour);
  checkTexts(CANCELLATIONS_HELP, cancellationsTour);
});

const TRK = { source: 'po', ref_id: 990201, tracking_number: '1Z999AA10123456784', carrier: 'UPS', carrier_key: null, added_at: '2026-12-01T15:00:00Z',
  tracking_status: 'InTransit', tracking_sub_status: null, last_checkpoint: 'Departed from facility', last_move_at: '2026-12-02T15:00:00Z',
  box_kind: 'box', box_number: 1, order_id: 9902, order_code: 'PO-E2EGUIDE', party: 'E2E Guide Supplier', order_number: null, ordered_on: '2026-12-01', pairs: 6, has_feed: true, parcel: 1 };

test('Undelivered: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/undelivered/recheck', (route) => route.fulfill(json({ ok: true, last: null })));
  await page.route('**/api/undelivered?*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/undelivered');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('und-load-failed')).toBeVisible();
  await expect(page.getByTestId('und-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  // The "Marked delivered" tab does not say "nothing" about a list that was never read.
  await page.getByRole('tab', { name: /^Marked delivered/ }).click();
  await expect(page.getByTestId('und-load-failed')).toBeVisible();
  await expect(page.getByTestId('und-marked-empty')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Not delivered' }).click();

  await page.unroute('**/api/undelivered?*');
  await page.route('**/api/undelivered?*', (route) => route.fulfill(json({ ok: true, rows: [TRK], marked: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.und-table tbody tr')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These choose what the list shows.');
  await page.keyboard.press('Escape');

  // Nothing ticked: the two files cannot be made, and the guide says why.
  await page.getByLabel('Tick all shown').uncheck();
  await expect(fab).toHaveAttribute('data-help', 'none_ticked');
  await page.getByLabel('Tick all shown').check();
  // The exact reason the list is empty.
  await page.getByLabel('Search').fill('zzzz-nothing');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.getByLabel('Search').fill('');
  await page.getByRole('tab', { name: 'Online orders' }).click();
  await expect(fab).toHaveAttribute('data-help', 'empty_source');
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await page.getByRole('tab', { name: /^Marked delivered/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'marked_empty');
  await page.getByRole('tab', { name: 'Not delivered' }).click();

  // The "Mark delivered" dialog closes an open guide (it has no key of its own).
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '✓ Mark delivered' }).click();
  await expect(page.getByRole('dialog')).toContainText('Only do this when the courier');
});

test('Undelivered: a full list of 2,000 numbers says so', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/undelivered/recheck', (route) => route.fulfill(json({ ok: true, last: null })));
  const rows = Array.from({ length: 2000 }, (_, i) => ({ ...TRK, ref_id: 990300 + i, tracking_number: `1Z999AA1${String(10000000 + i)}` }));
  await page.route('**/api/undelivered?*', (route) => route.fulfill(json({ ok: true, rows, marked: [] })));
  await page.goto('/ph/undelivered');
  await expect(page.getByTestId('und-capped')).toContainText('This list shows up to 2,000 numbers');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'capped');
});

const DUP = { id: 990401, tracking_number: '1Z999AA10123456784', supplier_name: 'E2E Guide Supplier', batch_id: 99041, batch_code: 'B-990410', box_number: 2,
  prior_batch_id: 99040, prior_batch_code: 'B-990400', prior_box_number: 1, prior_supplier: 'E2E Guide Supplier', prior_at: '2026-12-20T15:00:00Z', same_batch: false,
  detected_at: '2026-12-28T15:00:00Z', detected_by: 'E2E Warehouse', status: 'open' };
const HANDLED = { ...DUP, id: 990402, status: 'handled', handled_note: 'Told the supplier.', handled_by: 'Alex', handled_at: '2026-12-28T16:00:00Z' };
const dups = (rows) => json({ ok: true, rows, bySupplier: [{ supplier: 'E2E Guide Supplier', total: 2, open: 1, last_at: '2026-12-28T15:00:00Z' }] });

test('Duplicate Tracking: a list that fails says so, the reader never gets a text about “Close…”, a link to a hidden entry says so', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/tracking-duplicates*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/dup-tracking');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('dup-load-failed')).toBeVisible();
  await expect(page.getByTestId('dup-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/tracking-duplicates*');
  await page.route('**/api/tracking-duplicates*', (route) => route.fulfill(dups([DUP])));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('#dup-990401')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close…' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'waiting');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These count the duplicates of each supplier.');
  await page.keyboard.press('Escape');
  // An empty list says the exact reason.
  await page.unroute('**/api/tracking-duplicates*');
  await page.route('**/api/tracking-duplicates*', (route) => route.fulfill(dups([])));
  await page.getByLabel('Search').fill('zzzz');
  await expect(page.getByTestId('dup-empty')).toHaveText('Nothing matches the search.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  // An alert's link to an entry that is not on the tab.
  await page.goto('/dup-tracking?d=990499');
  await expect(page.getByTestId('dup-focus-gone')).toContainText('Entry #990499');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'focus_gone');
});

test('Duplicate Tracking: an admin is asked before “Reopen” clears the decision', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  let posted = 0;
  await page.route('**/api/tracking-duplicates*', (route) => {
    if (route.request().method() === 'POST') { posted += 1; return route.fulfill(json({ ok: true, row: { ...HANDLED, status: 'open' } })); }
    return route.fulfill(dups([DUP, HANDLED]));
  });
  await page.goto('/dup-tracking?status=all');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'to_close');
  const asked = [];
  page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.locator('#dup-990402').getByRole('button', { name: 'Reopen' }).click();
  expect(asked[0]).toContain('Told the supplier.');
  expect(posted).toBe(0);
  page.once('dialog', (d) => d.accept());
  await page.locator('#dup-990402').getByRole('button', { name: 'Reopen' }).click();
  await expect.poll(() => posted).toBe(1);
  // The "Close this duplicate" dialog closes an open guide.
  await page.locator('#dup-990401').getByRole('button', { name: 'Close…' }).click();
  await expect(page.getByRole('dialog')).toContainText('What was decided?');
});

const CX = { id: 990501, platform: 'alias', order_number: '206557037', order_key: '206557037', product: 'E2E Guide Shoe', sku: 'E2E-GUIDE-001', size: '9',
  reason: null, note: null, flags: [], photo_id: null, source: 'typed', sent_by: 'E2E Warehouse', sent_by_user_id: 1, created_at: '2026-12-29T15:00:00Z',
  submitted_at: null, submitted_by: null, details_from: null, order_match: null, platform_ref: null };
const NO_NUM = { ...CX, id: 990502, order_number: null, order_key: null, flags: ['no_number'] };
const cxs = (rows) => json({ ok: true, rows, capped: false, me: { uid: 7, canRemoveAny: false } });

test('Cancellations: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/cancellations/list*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/cancellations');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('cx-load-failed')).toBeVisible();
  await expect(page.getByTestId('cx-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/cancellations/list*');
  await page.route('**/api/cancellations/list*', (route) => route.fulfill(cxs([])));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('cx-empty')).toHaveText('Nothing recorded in this period.');
  await expect(fab).toHaveAttribute('data-help', 'empty');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('The words here say whether nothing was recorded in the period');
  // "Every situation" holds the full text of each key.
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('button', { name: 'No order was sent to cancel in this period.' })).toBeVisible();
});

test('Cancellations: a Save that is refused says so ON the line, and “Copy” never says Copied when nothing was copied', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true }); });
  await page.route('**/api/cancellations/list*', (route) => route.fulfill(cxs([CX, NO_NUM])));
  await page.route('**/api/cancellations/save', (route) => route.fulfill(json({ ok: false, error: 'That order number is already logged as #990501 (sent by E2E Warehouse).' }, 409)));
  await page.goto('/ph/cancellations');
  const fab = page.getByTestId('page-guide');
  // A photo with no number is the thing to do now.
  await expect(fab).toHaveAttribute('data-help', 'missing');
  const row = page.locator('.cx-row[data-id="990502"]');
  await row.getByRole('button', { name: /Type the order #/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'editing');
  await row.getByPlaceholder('as printed on the photo').fill('206557037');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByTestId('cx-row-error')).toContainText('already logged as #990501');
  await expect(row.getByPlaceholder('as printed on the photo')).toHaveValue('206557037');
  await expect(fab).toHaveAttribute('data-help', 'edit_error');
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('cx-row-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'missing');

  // The clipboard refuses: no green "Copied", a red line on the row instead.
  const first = page.locator('.cx-row[data-id="990501"]');
  await first.getByRole('button', { name: 'Copy' }).click();
  await expect(first.getByTestId('cx-row-error')).toContainText('was NOT copied');
  await expect(page.locator('.cx-page .ok.mt')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'row_error');
});
