// The "?" guide on Rescale Requests and Inbound Issues (docs/context/page-guide.md), and the
// fixes the scenario QA asked for. Pure rules first, then a browser pass on each page. The
// browser tests answer the list calls themselves, so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { RESCALE_REQ_HELP, rescaleReqHelpKey, rescaleReqTour } from '../src/lib/help/rescaleRequests.js';
import { INBOUND_ISSUES_HELP, inboundIssuesHelpKey, inboundIssuesTour } from '../src/lib/help/inboundIssues.js';
import { STATUSES, AGE_FLAGS, OUTCOMES } from '../src/lib/inboundIssues.js';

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

test('rescale requests guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, rows: 3 };
  expect(rescaleReqHelpKey({})).toBe('loading');
  expect(rescaleReqHelpKey({ error: true })).toBe('load_error');
  expect(rescaleReqHelpKey({ form: 'new' })).toBe('form');
  expect(rescaleReqHelpKey({ form: 'new', formError: true })).toBe('form_error');
  expect(rescaleReqHelpKey({ form: 'done', formError: true })).toBe('form_done');
  // What the person is doing wins over everything the list says.
  expect(rescaleReqHelpKey({ ...list, auditing: true, auditMode: 'scan', auditCam: true, error: true })).toBe('audit_camera');
  expect(rescaleReqHelpKey({ ...list, auditing: true, auditMode: 'scan', error: true, refused: true })).toBe('audit_error');
  expect(rescaleReqHelpKey({ ...list, auditing: true, auditMode: 'scan', refused: true })).toBe('audit_scan_refused');
  expect(rescaleReqHelpKey({ ...list, auditing: true, auditMode: 'scan' })).toBe('audit_scan');
  expect(rescaleReqHelpKey({ ...list, auditing: true, auditMode: 'type', auditCam: true, refused: true })).toBe('audit_type');
  expect(rescaleReqHelpKey({ ...list, editing: true, error: true })).toBe('editing');
  expect(rescaleReqHelpKey({ ...list, cancelling: true })).toBe('cancelling');
  expect(rescaleReqHelpKey({ ...list, error: true, dirty: true })).toBe('error');
  expect(rescaleReqHelpKey({ loaded: true, rows: 0, canAudit: true })).toBe('empty');
  expect(rescaleReqHelpKey({ ...list, dirty: true, capped: true, canCreate: true })).toBe('plan_unsaved');
  expect(rescaleReqHelpKey({ ...list, capped: true, canAudit: true, open: true })).toBe('capped');
  expect(rescaleReqHelpKey({ ...list, canAudit: true, open: true })).toBe('to_count');
  expect(rescaleReqHelpKey({ ...list, canAudit: true, audited: true, counted: true })).toBe('counted');
  // Only cancelled requests in the list: nothing there is counted.
  expect(rescaleReqHelpKey({ ...list, canAudit: true })).toBe('ready');
  expect(rescaleReqHelpKey({ ...list, canCreate: true, open: true, audited: true })).toBe('ph_plan');
  expect(rescaleReqHelpKey({ ...list, canCreate: true, open: true })).toBe('ph_open');
  expect(rescaleReqHelpKey({ ...list, canCreate: true })).toBe('ready');
});

test('inbound issues guide: the key follows the screen, in priority order', () => {
  const ph = { loaded: true, rows: 4, canWork: true };
  const wh = { loaded: true, rows: 4 };
  expect(inboundIssuesHelpKey({})).toBe('loading');
  expect(inboundIssuesHelpKey({ error: true })).toBe('load_error');
  expect(inboundIssuesHelpKey({ ...ph, rows: 0, focus: true, focusMissing: true, error: true })).toBe('one_missing');
  expect(inboundIssuesHelpKey({ ...ph, rows: 0, focus: true })).toBe('one_opening');
  expect(inboundIssuesHelpKey({ ...ph, rows: 1, focus: true, view: 'open', urgent: true })).toBe('one');
  expect(inboundIssuesHelpKey({ ...ph, claimErr: true, error: true })).toBe('not_done');
  expect(inboundIssuesHelpKey({ ...ph, error: true, view: 'open' })).toBe('error');
  expect(inboundIssuesHelpKey({ ...ph, rows: 0, q: true, sup: true, view: 'open' })).toBe('empty_search');
  expect(inboundIssuesHelpKey({ ...ph, rows: 0, sup: true, view: 'open' })).toBe('empty_supplier');
  for (const [view, key] of [['open', 'empty_new'], ['mine', 'empty_mine'], ['warehouse', 'empty_jobs'], ['resolved', 'empty'], ['all', 'empty']])
    expect(inboundIssuesHelpKey({ ...ph, rows: 0, view })).toBe(key);
  expect(inboundIssuesHelpKey({ ...ph, capped: true, view: 'open', urgent: true })).toBe('capped');
  expect(inboundIssuesHelpKey({ ...ph, view: 'open', urgent: true, late: true })).toBe('urgent');
  expect(inboundIssuesHelpKey({ ...ph, view: 'open', late: true })).toBe('take');
  expect(inboundIssuesHelpKey({ ...ph, view: 'in_progress', late: true })).toBe('late');
  expect(inboundIssuesHelpKey({ ...ph, view: 'in_progress' })).toBe('working');
  expect(inboundIssuesHelpKey({ ...ph, view: 'mine' })).toBe('working');
  expect(inboundIssuesHelpKey({ ...ph, view: 'waiting' })).toBe('waiting');
  expect(inboundIssuesHelpKey({ ...ph, view: 'warehouse', late: true })).toBe('jobs_ph');
  expect(inboundIssuesHelpKey({ ...ph, view: 'resolved' })).toBe('resolved');
  expect(inboundIssuesHelpKey({ ...ph, view: 'all' })).toBe('all');
  // The warehouse never gets a text about buttons it does not have.
  expect(inboundIssuesHelpKey({ ...wh, view: 'warehouse' })).toBe('wh_jobs');
  expect(inboundIssuesHelpKey({ ...wh, view: 'resolved' })).toBe('resolved');
  for (const view of ['open', 'in_progress', 'waiting', 'mine', 'all']) expect(inboundIssuesHelpKey({ ...wh, view, urgent: true, late: true })).toBe('wh');
});

test('both guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(RESCALE_REQ_HELP, rescaleReqTour);
  checkTexts(INBOUND_ISSUES_HELP, inboundIssuesTour);
  // The guide quotes the page's own labels: a renamed label fails here.
  const all = JSON.stringify(INBOUND_ISSUES_HELP) + JSON.stringify(inboundIssuesTour('working')) + JSON.stringify(inboundIssuesTour('wh'));
  for (const label of Object.values(STATUSES)) expect(all, label).toContain(label);
  for (const label of Object.values(AGE_FLAGS)) expect(all, label).toContain(label);
  for (const k of ['refund', 'partial_refund', 'credit']) expect(all.toLowerCase(), k).toContain(OUTCOMES.find(([v]) => v === k)[1].toLowerCase().replace('refunded', 'refund'));
});

const REQ = { id: 990001, sku: 'E2E-GUIDE-001', sku_all: 'E2E-GUIDE-001', name: 'E2E Guide Shoe', reason: 'recount', price: null, status: 'open',
  sizes: [{ size: '9', qty: 3 }], actual_sizes: null, listing: null, requested_by: 'E2E PH', created_at: '2026-12-29T15:00:00Z', vins: [] };

test('Rescale Requests: a list that fails says so with a way to read again, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/rescale-requests/list*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/rescalereq');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rc-load-failed')).toBeVisible();
  await expect(page.getByTestId('rc-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/rescale-requests/list*');
  await page.route('**/api/rescale-requests/list*', (route) => route.fulfill(json({ ok: true, requests: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('rc-empty')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'empty');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('No request was made in this period with this status.');
});

test('Rescale Requests: a count is not thrown away without asking, and a request that stopped being open closes the count', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let list = [REQ, { ...REQ, id: 990002, name: 'E2E Guide Shoe Two', sku: 'E2E-GUIDE-002', sku_all: 'E2E-GUIDE-002' }];
  await page.route('**/api/rescale-requests/list*', (route) => route.fulfill(json({ ok: true, requests: list })));
  let scan = json({ ok: true, kind: 'upc', size: '9', upc: '195866000001', source: 'stockx', warn: 'Our records have this barcode as size 8 — the box says 9. Counted as 9; the pairs on file need fixing.' });
  await page.route('**/api/rescale-requests/audit-scan', (route) => route.fulfill(scan));
  await page.goto('/rescalereq?status=open');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'to_count');
  const card = page.locator('.rc-item', { hasText: 'E2E-GUIDE-001' });
  await card.getByRole('button', { name: /Audit shelf/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'audit_scan');
  const box = card.locator('.rc-audit-scan input');
  await box.fill('195866000001'); await box.press('Enter');
  await expect(card.locator('.size-line .qty').first()).toHaveValue('1');
  // A counted scan with a warning is NOT listed under "didn't count".
  await expect(card.locator('.rc-audit-warns')).toContainText('Counted, with a warning (1)');
  await expect(card.locator('.rc-audit-fails:not(.rc-audit-warns)')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'audit_scan');

  // Cancel, and another request's Audit shelf, ask first. "No" keeps the count.
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await card.locator('.rc-audit').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('.rc-item', { hasText: 'E2E-GUIDE-002' }).getByRole('button', { name: /Audit shelf/ }).click();
  expect(asked.length).toBe(2);
  expect(asked[0]).toContain('not submitted yet');
  await expect(card.locator('.size-line .qty').first()).toHaveValue('1');

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('195866000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(card.locator('.scan-flash')).toContainText('that scan was not taken');
  await expect(card.locator('.size-line .qty').first()).toHaveValue('1');

  // PH cancels the request under the count: the next scan closes the panel and says why.
  scan = json({ ok: false, gone: true, error: 'PH cancelled this request while you were counting. There is nothing to count any more.' }, 409);
  list = [list[1]];
  await box.fill('195866000001'); await box.press('Enter');
  await expect(page.getByTestId('rc-error')).toContainText('PH cancelled this request');
  await expect(page.locator('.rc-audit')).toHaveCount(0);
  await expect(page.locator('.rc-item', { hasText: 'E2E-GUIDE-001' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'error');
});

test('Rescale Requests: PH sees the plan waiting, and the form has its own guide', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/rescale-requests/list*', (route) => route.fulfill(json({ ok: true,
    requests: [{ ...REQ, status: 'audited', actual_sizes: [{ size: '9', qty: 1 }, { size: '9', qty: 1 }], resolved_by: 'E2E Warehouse', resolved_at: '2026-12-29T16:00:00Z' }] })));
  await page.goto('/ph/request');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ph_plan');
  // One size on two rows is one cell: 2, the same as the total (it used to show 1 under a total of 2).
  await expect(page.locator('.rcmp tr').nth(2).locator('td').nth(1)).toHaveText('2');
  await page.getByRole('button', { name: '+ New request' }).click();
  await expect(fab).toHaveAttribute('data-help', 'form');
  await page.getByRole('button', { name: 'Submit request' }).click();
  await expect(fab).toHaveAttribute('data-help', 'form_error');
});

const CASE = { id: 990101, status: 'open', scope: 'shipment', type: 'shortfall', order_source: 'supplier', supplier: 'E2E Guide Supplier',
  description: 'Two pairs short.', expected_count: 12, received_count: 10, created_at: '2026-12-29T15:00:00Z', updated_at: '2026-12-29T15:00:00Z', photos: [] };
const issues = (rows, canWork) => json({ ok: true, rows, counts: { open: rows.length }, sources: { supplier: rows.length, online: 0 }, suppliers: [], canWork, me: canWork ? 7 : null, assignees: [] });

test('Inbound Issues: a list that fails says so with a way to read again, and the "?" follows the reader', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/inbound-issues/list*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/inbound-issues');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ii-load-failed')).toBeVisible();
  await expect(page.getByTestId('ii-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/inbound-issues/list*');
  await page.route('**/api/inbound-issues/list*', (route) => route.fulfill(issues([CASE], false)));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('#case-990101')).toBeVisible();
  // The warehouse has no Take it: its text is about reporting and jobs.
  await expect(fab).toHaveAttribute('data-help', 'wh');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These report a new problem.');
  await page.keyboard.press('Escape');
  // A dialog of the page closes the guide.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.unroute('**/api/inbound-issues/list*');
  await page.route('**/api/inbound-issues/list*', (route) => route.fulfill(issues([], false)));
  await page.getByRole('tab', { name: /^Mine/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'empty_mine');
});

test('Inbound Issues: "Copy for supplier" never says Copied when nothing was copied', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true }); });
  await page.route('**/api/inbound-issues/list*', (route) => route.fulfill(issues([CASE], true)));
  await page.goto('/ph/inbound-issues');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'take');
  await page.locator('#case-990101').getByRole('button', { name: 'Copy for supplier' }).click();
  await expect(page.getByTestId('ii-error')).toContainText('were NOT copied');
  await expect(page.getByTestId('ii-note')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'error');
});
