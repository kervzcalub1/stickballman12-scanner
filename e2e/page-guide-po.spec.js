// The "?" guide on the three staff Purchase Order pages (docs/context/page-guide.md): the
// "New Batch (Purchase Order)" form, the "Purchase Orders" list, and one order. Pure rules
// first, then a browser pass on each page. The browser tests answer the page's own calls
// themselves, so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { CREATE_PO_HELP, createPoHelpKey, createPoTour } from '../src/lib/help/createPo.js';
import { PO_OVERVIEW_HELP, poOverviewHelpKey, poOverviewTour } from '../src/lib/help/poOverview.js';
import { PO_DETAIL_HELP, PO_DETAIL_HELP_AUDITOR, PO_DETAIL_HELP_ADMIN, poDetailHelpKey, poDetailGuideFor, poDetailTour } from '../src/lib/help/poDetail.js';
import { PO_STATUS, boxStatusLabel, orderKindChip } from '../src/lib/postatus.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(steps.every(Boolean), k).toBeTruthy();
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('new batch guide: the key follows the screen, in priority order', () => {
  expect(createPoHelpKey({})).toBe('ready');
  expect(createPoHelpKey({ created: true, error: true })).toBe('created');
  expect(createPoHelpKey({ created: true, pdfNotSaved: true })).toBe('created_pdf');
  expect(createPoHelpKey({ error: true, suppliersFailed: true, noSuppliers: true, imported: true })).toBe('error');
  expect(createPoHelpKey({ suppliersFailed: true, imported: true })).toBe('suppliers_failed');
  expect(createPoHelpKey({ noSuppliers: true, imported: true })).toBe('no_suppliers');
  expect(createPoHelpKey({ imported: true })).toBe('imported');
});

test('purchase orders list guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, all: 5, rows: 5 };
  expect(poOverviewHelpKey({})).toBe('loading');
  expect(poOverviewHelpKey({ error: true })).toBe('load_error');
  expect(poOverviewHelpKey({ ...list, error: true, labelsWanted: true })).toBe('error');
  expect(poOverviewHelpKey({ loaded: true, all: 0, rows: 0, q: true })).toBe('none');
  expect(poOverviewHelpKey({ ...list, rows: 0, q: true, from: '2026-12-20', to: '2026-12-01' })).toBe('dates_backwards');
  expect(poOverviewHelpKey({ ...list, rows: 0, q: true, from: '2026-12-01', to: '2026-12-20' })).toBe('empty_search');
  expect(poOverviewHelpKey({ ...list, rows: 0, supplier: true })).toBe('empty_filters');
  expect(poOverviewHelpKey({ ...list, labelsWanted: true, blind: true, q: true })).toBe('labels_wanted');
  expect(poOverviewHelpKey({ ...list, blind: true, q: true })).toBe('blind');
  expect(poOverviewHelpKey({ ...list, rows: 2, supplier: true })).toBe('filtered');
  expect(poOverviewHelpKey(list)).toBe('ready');
});

test('one order guide: the key follows the screen, in priority order', () => {
  const o = { loaded: true, status: 'draft', labels: 2, delivered: 0, gone: 0, declared: 4, received: 0, unmatched: 0 };
  const st = { ...o, byStore: true, stores: 2, confirmed: true, status: 'receiving' };
  expect(poDetailHelpKey({})).toBe('loading');
  expect(poDetailHelpKey({ loadError: true, error: true })).toBe('load_error');
  // An open form of the page wins over everything the order says.
  expect(poDetailHelpKey({ ...o, form: 'details', error: true, labelsWanted: true })).toBe('editing_details');
  expect(poDetailHelpKey({ ...o, form: 'labels', status: 'receiving' })).toBe('adding_labels');
  expect(poDetailHelpKey({ ...o, form: 'assign', labelsWanted: true })).toBe('assigning_labels');
  expect(poDetailHelpKey({ form: 'details' })).toBe('loading');
  expect(poDetailHelpKey({ ...o, error: true, status: 'reconciled' })).toBe('error');
  expect(poDetailHelpKey({ ...st, audited: true, status: 'reconciled', untied: true })).toBe('store_audited');
  expect(poDetailHelpKey({ ...st, status: 'closed' })).toBe('closed');
  expect(poDetailHelpKey({ ...o, status: 'reconciled', labelsWanted: true })).toBe('reconciled');
  expect(poDetailHelpKey({ ...st, stores: 0, untied: true })).toBe('store_new');
  expect(poDetailHelpKey({ ...st, auditFailed: true, untied: true })).toBe('store_audit_failed');
  expect(poDetailHelpKey({ ...st, untied: true, labelsWanted: true, confirmed: false })).toBe('store_untied');
  expect(poDetailHelpKey({ ...st, labelsWanted: true, confirmed: false })).toBe('labels_wanted');
  expect(poDetailHelpKey({ ...st, confirmed: false, landed: true })).toBe('store_unconfirmed');
  expect(poDetailHelpKey({ ...st, landed: true })).toBe('store_to_audit');
  expect(poDetailHelpKey({ ...st, landed: true, status: 'shipped' })).toBe('store_open');
  expect(poDetailHelpKey(st)).toBe('store_open');
  expect(poDetailHelpKey({ ...o, labelsWanted: true, labels: 0 })).toBe('labels_wanted');
  expect(poDetailHelpKey({ ...o, labels: 0, declared: 0, received: 3 })).toBe('no_labels');
  expect(poDetailHelpKey({ ...o, declared: 0, received: 3, unmatched: 3, status: 'receiving' })).toBe('blind');
  expect(poDetailHelpKey({ ...o, received: 3, unmatched: 1, delivered: 2, gone: 2, status: 'receiving' })).toBe('unmatched');
  expect(poDetailHelpKey({ ...o, received: 3, delivered: 2, gone: 2, status: 'receiving' })).toBe('to_reconcile');
  expect(poDetailHelpKey({ ...o, received: 3, delivered: 1, gone: 2, status: 'receiving' })).toBe('receiving');
  expect(poDetailHelpKey({ ...o, delivered: 2, gone: 2 })).toBe('shipped');
  expect(poDetailHelpKey({ ...o, gone: 1 })).toBe('shipped');
  expect(poDetailHelpKey(o)).toBe('ready');
});

test('the three guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(CREATE_PO_HELP, createPoTour);
  checkTexts(PO_OVERVIEW_HELP, poOverviewTour);
  for (const who of [{}, { canAudit: true }, { canAudit: true, canUnaudit: true }]) {
    const g = poDetailGuideFor(who);
    checkTexts(g.help, g.tour);
    expect(poDetailTour('ready', who)).toEqual(g.tour('ready'));
  }
  // The three readers have the same situations; only the words about the audit differ.
  expect(Object.keys(PO_DETAIL_HELP_AUDITOR)).toEqual(Object.keys(PO_DETAIL_HELP));
  expect(Object.keys(PO_DETAIL_HELP_ADMIN)).toEqual(Object.keys(PO_DETAIL_HELP));
  // Every key the rule can return has a text.
  for (const k of ['editing_details', 'adding_labels', 'assigning_labels', 'load_error', 'loading', 'error', 'store_audited', 'closed', 'reconciled',
    'store_new', 'store_audit_failed', 'store_untied', 'labels_wanted', 'store_unconfirmed', 'store_to_audit', 'store_open', 'no_labels', 'blind',
    'unmatched', 'to_reconcile', 'receiving', 'shipped', 'ready']) expect(PO_DETAIL_HELP[k], k).toBeTruthy();
});

test('one order guide: a reader never gets the words for a button they do not have', () => {
  const all = (who) => { const g = poDetailGuideFor(who); return JSON.stringify(g.help) + Object.keys(g.help).map((k) => JSON.stringify(g.tour(k))).join(''); };
  // Flags are false until the server answered: nobody is promised a button early.
  expect(poDetailGuideFor().help).toBe(PO_DETAIL_HELP);
  expect(poDetailGuideFor({ canAudit: true }).help).toBe(PO_DETAIL_HELP_AUDITOR);
  expect(poDetailGuideFor({ canAudit: true, canUnaudit: true }).help).toBe(PO_DETAIL_HELP_ADMIN);
  const ph = all({}); const auditor = all({ canAudit: true }); const admin = all({ canAudit: true, canUnaudit: true });
  // PH without the audit privilege: never told to press "Mark audited" or "Undo the audit".
  expect(ph).not.toContain('Press “Mark audited”');
  expect(ph).not.toContain('When “Mark audited” is shown');
  expect(ph).toContain('You do not have the button “Mark audited”.');
  expect(ph).not.toContain('“Undo the audit”');
  // The auditor marks it, and cannot undo it.
  expect(auditor).toContain('Press “Mark audited”');
  expect(auditor).not.toContain('“Undo the audit”');
  expect(auditor).toContain('Only an admin can undo an audit.');
  // An admin has both.
  expect(admin).toContain('Press “Mark audited”');
  expect(admin).toContain('Press “Undo the audit”');
});

test('the guides quote the pages’ own labels: a renamed label fails here', () => {
  const list = JSON.stringify(PO_OVERVIEW_HELP) + Object.keys(PO_OVERVIEW_HELP).map((k) => JSON.stringify(poOverviewTour(k))).join('');
  for (const { label } of Object.values(PO_STATUS)) expect(list, label).toContain(`“${label}”`);
  expect(list).toContain(`“${orderKindChip({ order_kind: 'shoes' }).label}”`);
  expect(list).toContain(`“${orderKindChip({ order_kind: 'boxes' }).label}”`);
  const one = JSON.stringify(PO_DETAIL_HELP_ADMIN) + Object.keys(PO_DETAIL_HELP_ADMIN).map((k) => JSON.stringify(poDetailTour(k, { canAudit: true, canUnaudit: true }))).join('');
  for (const s of ['pending', 'packed', 'pre_transit', 'shipped', 'in_transit', 'delivered']) expect(one, s).toContain(`“${boxStatusLabel(s)}”`);
  // RECEIPT_KINDS in src/components/PoDropoffReceipts.jsx (a .jsx file cannot be imported here).
  expect(one).toContain('“Purchase receipt”');
  expect(one).toContain('“Drop-off receipt”');
});

// ---------------------------------------------------------------- browser: the form ----
test('New Batch: supplier accounts that fail to load say so with a way to read again, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/po/suppliers*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/ph/purchase-orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('po-suppliers-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'suppliers_failed');
  await page.unroute('**/api/po/suppliers*');
  await page.route('**/api/po/suppliers*', (route) => route.fulfill(json({ ok: true, suppliers: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('po-suppliers-failed')).toHaveCount(0);
  await expect(page.getByTestId('po-no-suppliers')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'no_suppliers');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This box says why no supplier can be picked.');
});

test('New Batch: Cancel asks before typed work is thrown away, and the created screen says what happened', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/po/suppliers*', (route) => route.fulfill(json({ ok: true, suppliers: [{ id: 990301, name: 'E2E Guide Supplier', username: 'e2e_guide_sup' }] })));
  let created = 0;
  await page.route('**/api/po/create', (route) => { created++; return route.fulfill(json({ ok: true,
    po: { id: 990311, po_code: 'PO-990311', supplier_name: 'E2E Guide Supplier', tag_code: 'E2E TAG', order_kind: 'shoes' },
    boxes: [{ id: 990321, box_number: 1, tracking_number: '1ZE2EGUIDE0000001' }] })); });
  await page.goto('/ph/purchase-orders');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  // "Create batch" with no supplier: the red message, and the "?" turns to it.
  await page.getByRole('button', { name: 'Create batch' }).click();
  await expect(page.getByTestId('po-new-error')).toContainText('Pick a supplier account.');
  await expect(fab).toHaveAttribute('data-help', 'error');
  expect(created).toBe(0);
  // Something is typed: Cancel asks, and "No" keeps the form.
  await page.getByPlaceholder('Tracking number').fill('1ZE2EGUIDE0000001');
  const asked = [];
  page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(asked.length).toBe(1);
  expect(asked[0]).toContain('not saved');
  await expect(page.getByPlaceholder('Tracking number')).toHaveValue('1ZE2EGUIDE0000001');
  await page.locator('[data-guide="po-new-details"] select').first().selectOption('990301');
  await page.getByRole('button', { name: 'Create batch' }).click();
  await expect(page.locator('[data-guide="po-created"]')).toContainText('PO-990311 created');
  await expect(fab).toHaveAttribute('data-help', 'created');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This card is the order you just created.');
});

// ---------------------------------------------------------------- browser: the list ----
const PO = { id: 990401, po_code: 'PO-990401', supplier_name: 'E2E Guide Supplier', supplier_user_id: 990301, tag_code: 'E2E TAG', status: 'draft',
  order_kind: 'shoes', manifest_scope: 'box', raised_by: 'ph', date_of_purchase: '2026-12-20', created_at: '2026-12-20T15:00:00Z',
  box_count: 2, shipped_count: 0, delivered_count: 0, unit_count: 4, received_units: 0, dropoff_receipt_count: 0, replacement_count: 0,
  tracking_numbers: ['1ZE2EGUIDE0000001'], lines: [{ sku: 'E2E-GUIDE-001', name: 'E2E Guide Shoe', qty: 4, upcs: [] }] };

test('Purchase Orders: a list that fails says so with a way to read again, and the "?" follows the filters', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/po/list*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/ph/po-status');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('po-list-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('po-list-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/po/list*');
  await page.route('**/api/po/list*', (route) => route.fulfill(json({ ok: true,
    pos: [PO, { ...PO, id: 990402, po_code: 'PO-990402', labels_requested_at: '2026-12-21T15:00:00Z', supplier_name: 'E2E Other Supplier', tracking_numbers: [], lines: [] }] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.po-list .po-ov')).toHaveCount(2);
  // The old red message is gone once a read worked.
  await expect(page.getByTestId('po-list-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'labels_wanted');
  await page.getByLabel(/^Search by shoe name/).fill('E2E Guide Shoe');
  await expect(page.locator('.po-list .po-ov')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'filtered');
  await page.getByLabel(/^Search by shoe name/).fill('nothing-like-this-zz');
  await expect(page.getByTestId('po-list-empty')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This finds an order.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.locator('.po-ov-filters input[type="date"]').first().fill('2026-12-25');
  await page.locator('.po-ov-filters input[type="date"]').nth(1).fill('2026-12-01');
  await expect(fab).toHaveAttribute('data-help', 'dates_backwards');
});

// ---------------------------------------------------------------- browser: one order ----
const BOX = (n, over = {}) => ({ id: 990500 + n, po_id: 990401, box_number: n, kind: 'original', status: 'pending', tracking_number: `1ZE2EGUIDE000000${n}`,
  carrier_key: null, carrier: null, tracking_events: [], received_units: 0, label_page: null, po_store_id: null, ...over });
const LINE = (n, boxId, over = {}) => ({ id: 990600 + n, po_id: 990401, po_box_id: boxId, sku: 'E2E-GUIDE-001', name: 'E2E Guide Shoe', size: String(8 + n),
  qty_expected: 2, unit_cost: null, tip: null, entered_on_behalf: false, ...over });
const detail = (over = {}) => ({ ok: true, po: { ...PO, ...(over.po || {}) }, boxes: over.boxes || [BOX(1), BOX(2)],
  lines: over.lines || [LINE(1, 990501), LINE(2, 990502)], batches: over.batches || [], stores: over.stores || [], untied_boxes: over.untied_boxes || [], labelFiles: [] });
// Everything the order page asks for that a test does not care about answers "nothing there".
async function quietPoCalls(page) {
  await page.route('**/api/po/label-restore*', (route) => route.fulfill(json({ ok: true, removed: [] })));
  await page.route('**/api/po/dropoff*', (route) => route.fulfill(json({ ok: true, receipts: [] })));
  await page.route('**/api/po/list*', (route) => route.fulfill(json({ ok: true, pos: [PO] })));
}

test('One order: an order that fails to load says so with a way to read again, and the "?" follows the order', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quietPoCalls(page);
  await page.route('**/api/po/get*', (route) => route.fulfill(json({ ok: false, error: 'Purchase order not found.' }, 404)));
  await page.goto('/ph/po-status?po=990401');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('po-load-failed')).toBeVisible();
  await expect(page.getByTestId('po-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/po/get*');
  await page.route('**/api/po/get*', (route) => route.fulfill(json(detail())));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.po-lbl')).toHaveCount(2);
  await expect(page.getByTestId('po-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  // The inline forms have their own text, and closing one gives the order's text back.
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(fab).toHaveAttribute('data-help', 'editing_details');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This form changes the order itself.');
  await page.keyboard.press('Escape');
  await page.locator('[data-guide="po-details-form"]').getByRole('button', { name: 'Cancel' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByRole('button', { name: '+ Add label' }).click();
  await expect(fab).toHaveAttribute('data-help', 'adding_labels');
  await page.locator('[data-guide="po-add-labels-form"]').getByRole('button', { name: 'Cancel' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  // The walkthrough lights parts that are really on the screen, and Escape closes it.
  await fab.click();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is the order and where it stands.');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
});

test('One order: the states of an ordinary order each get their own text', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quietPoCalls(page);
  let body = detail({ po: { labels_requested_at: '2026-12-21T15:00:00Z', labels_requested_by: 'E2E Supplier' }, boxes: [BOX(1, { tracking_number: null }), BOX(2, { tracking_number: null })] });
  await page.route('**/api/po/get*', (route) => route.fulfill(json(body)));
  await page.goto('/ph/po-status?po=990401');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('po-labels-wanted')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'labels_wanted');
  await page.getByRole('button', { name: /Assign labels to 2 boxes/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'assigning_labels');
  // Received with nothing declared.
  body = detail({ po: { status: 'receiving' }, boxes: [BOX(1, { status: 'delivered', received_units: 3 }), BOX(2, { status: 'in_transit' })], lines: [],
    batches: [{ id: 990701, batch_code: 'B-E2E-GUIDE', units: 3, status: 'open', date_received: '2026-12-22' }] });
  await page.reload();
  await expect(page.locator('.po-ov-batches')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'blind');
  // Pairs on no label.
  body = detail({ po: { status: 'receiving' }, boxes: [BOX(1, { status: 'delivered', received_units: 3 }), BOX(2, { status: 'in_transit' })],
    batches: [{ id: 990701, batch_code: 'B-E2E-GUIDE', units: 5, status: 'open', date_received: '2026-12-22' }] });
  await page.reload();
  await expect(page.getByTestId('po-unmatched')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'unmatched');
  // A reconciled order: read only.
  body = detail({ po: { status: 'reconciled' }, boxes: [BOX(1, { status: 'delivered', received_units: 2 }), BOX(2, { status: 'delivered', received_units: 2 })],
    batches: [{ id: 990701, batch_code: 'B-E2E-GUIDE', units: 4, status: 'done', date_received: '2026-12-22' }] });
  await page.reload();
  await expect(page.locator('.po-lbl')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'reconciled');
  await expect(page.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is the order and where it stands.');
});

const STORE = { id: 990801, name: 'E2E Store Dallas', declared_units: 4, declared_total: 440, unpriced_lines: 0, box_count: 1, charged_total: null };
const VARIANCE = (over = {}) => ({ landed: { landed: true, all_in: true, override: null, labels: 1, labels_in: 1, open_batches: 0, overdue: [] }, untied_units: 0, list_after_receiving: false, tax_pct: null,
  totals: { declared_units: 4, declared_total: 440, receipt_total: null, charged_total: null, received_units: 3, short: 1, over: 0, owed: 110, overcharge: 0, undercharge: 0, expected_charge: null },
  stores: [{ store_id: 990801, name: 'E2E Store Dallas', declared_units: 4, declared_total: 440, receipt_total: null, charged_total: null, received_units: 3, short: 1, over: 0, owed: 110,
    unpriced_short: 0, charge_flag: null, charged_minus_expected: null, charged_minus_declared: null, credit_agreed: null, credit_received: null, credit_note: null, skus: [] }], ...over });
const storeDetail = () => detail({ po: { by_store: true, status: 'receiving', manifest_scope: 'po', list_confirmed_at: '2026-12-21T15:00:00Z', list_confirmed_by: 'E2E Supplier' },
  boxes: [BOX(1, { status: 'delivered', received_units: 3, po_store_id: 990801 })], lines: [LINE(1, null, { po_store_id: 990801, unit_cost: 110, qty_expected: 4 })],
  batches: [{ id: 990701, batch_code: 'B-E2E-GUIDE', units: 3, status: 'done', date_received: '2026-12-22' }], stores: [STORE] });

test('One order: a store order that landed — the audit that fails to load can be read again, and each reader gets their own words', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quietPoCalls(page);
  await page.route('**/api/po/get*', (route) => route.fulfill(json(storeDetail())));
  await page.route('**/api/po/audit*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/ph/po-status?po=990401');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('po-audit-load-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'store_audit_failed');
  // PH without the audit privilege: the audit is ready, and the text does not send them to a button they lack.
  await page.unroute('**/api/po/audit*');
  await page.route('**/api/po/audit*', (route) => route.fulfill(json({ ok: true, variance: VARIANCE(), charges: [], receipts: [], can: { audit: false, unaudit: false } })));
  await page.locator('[data-guide="po-audit"]').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.store-audit-table')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark audited' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'store_to_audit');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: 'This store order has landed and waits for the audit.' }).click();
  const sheet = page.locator('.rcn-help-sheet');
  await expect(sheet).toContainText('You do not have the button “Mark audited”.');
  await expect(sheet).not.toContainText('Press “Mark audited”');
  await page.keyboard.press('Escape');

  // The auditor: the button is there, and the text says to press it.
  await page.unroute('**/api/po/audit*');
  await page.route('**/api/po/audit*', (route) => route.fulfill(json({ ok: true, variance: VARIANCE(), charges: [], receipts: [], can: { audit: true, unaudit: false } })));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Mark audited' })).toBeEnabled();
  await expect(fab).toHaveAttribute('data-help', 'store_to_audit');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: 'This store order has landed and waits for the audit.' }).click();
  await expect(page.locator('.rcn-help-sheet')).toContainText('Press “Mark audited”');
  await page.keyboard.press('Escape');

  // Received boxes tied to no store come first.
  await page.unroute('**/api/po/get*');
  await page.route('**/api/po/get*', (route) => route.fulfill(json({ ...storeDetail(),
    untied_boxes: [{ id: 990901, batch_id: 990701, batch_code: 'B-E2E-GUIDE', box_number: 2, tracking_number: null, units: 2 }] })));
  await page.reload();
  await expect(page.locator('.store-untied')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'store_untied');
});
