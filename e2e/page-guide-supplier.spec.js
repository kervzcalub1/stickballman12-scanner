// The "?" guide on the SUPPLIER PORTAL (docs/context/page-guide.md): the home, the list
// "Outbound Shipments" and one shipment, and the fixes the scenario QA asked for. Pure rules
// first, then browser passes. The browser tests answer the PO calls themselves, so they do
// not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { SUPPLIER_HOME_HELP, supplierHomeHelpKey, supplierHomeTour,
  SUPPLIER_LIST_HELP, supplierListHelpKey, supplierListTour,
  SUPPLIER_ORDER_HELP, supplierOrderHelpKey, supplierOrderTour } from '../src/lib/help/supplierPortal.js';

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
const GUIDES = [[SUPPLIER_HOME_HELP, supplierHomeTour], [SUPPLIER_LIST_HELP, supplierListTour], [SUPPLIER_ORDER_HELP, supplierOrderTour]];

test('supplier list guide: the key follows the screen, in priority order', () => {
  expect(supplierHomeHelpKey()).toBe('home');
  expect(supplierListHelpKey({})).toBe('loading');
  expect(supplierListHelpKey({ loadError: true, error: true })).toBe('load_error');
  // The form the person is filling wins over everything the list says.
  expect(supplierListHelpKey({ formOpen: true, loadError: true, formKind: 'shoes' })).toBe('new');
  expect(supplierListHelpKey({ formOpen: true, error: true, formKind: 'boxes' })).toBe('new_error');
  expect(supplierListHelpKey({ formOpen: true, loaded: true, rows: 3, formKind: 'boxes' })).toBe('new_boxes');
  expect(supplierListHelpKey({ formOpen: true, loaded: true, formKind: 'shoes', formByStore: true })).toBe('new_stores');
  expect(supplierListHelpKey({ loaded: true, error: true, rows: 0 })).toBe('error');
  expect(supplierListHelpKey({ loaded: true, rows: 0, receiptDue: true })).toBe('empty');
  expect(supplierListHelpKey({ loaded: true, rows: 2, receiptDue: true, open: true })).toBe('receipt_due');
  expect(supplierListHelpKey({ loaded: true, rows: 2, open: true })).toBe('open');
  expect(supplierListHelpKey({ loaded: true, rows: 2 })).toBe('ready');
});

test('supplier shipment guide: the key follows the screen, in priority order', () => {
  const d = { loaded: true, status: 'draft', perBox: true, own: 2, open: 2 };
  expect(supplierOrderHelpKey({})).toBe('order_loading');
  expect(supplierOrderHelpKey({ loadError: true, error: true })).toBe('order_load_error');
  expect(supplierOrderHelpKey({ ...d, error: true, canShip: true })).toBe('error');
  // A store order, while it is being prepared.
  const st = { ...d, byStore: true };
  expect(supplierOrderHelpKey({ ...st, stores: 0, awaitingLabels: true })).toBe('store_empty');
  expect(supplierOrderHelpKey({ ...st, stores: 2, labelToSend: true, awaitingLabels: true })).toBe('store_send');
  expect(supplierOrderHelpKey({ ...st, stores: 2, awaitingLabels: true })).toBe('store_wait');
  expect(supplierOrderHelpKey({ ...st, stores: 2 })).toBe('store_confirm');
  expect(supplierOrderHelpKey({ ...st, stores: 2, confirmed: true })).toBe('store');
  // A shipment the supplier packs.
  expect(supplierOrderHelpKey({ ...d, canShip: true, awaitingLabels: true, lines: 4 })).toBe('ship_ready');
  expect(supplierOrderHelpKey({ ...d, awaitingLabels: true, packed: 2, lines: 4 })).toBe('labels_wait');
  expect(supplierOrderHelpKey({ ...d, packed: 2, lines: 4, boxesOrder: true })).toBe('ask_labels');
  expect(supplierOrderHelpKey({ ...d, packed: 1, lines: 4, boxesOrder: true })).toBe('fill_boxes');
  expect(supplierOrderHelpKey({ ...d, perBox: false, lines: 4 })).toBe('fill_whole');
  expect(supplierOrderHelpKey({ ...d, lines: 0 })).toBe('fill_choice');
  expect(supplierOrderHelpKey({ ...d, lines: 0, orderedList: true })).toBe('fill');
  expect(supplierOrderHelpKey({ ...d, lines: 4 })).toBe('fill');
  // No longer being packed.
  const out = { loaded: true, own: 2, perBox: true, lines: 4 };
  expect(supplierOrderHelpKey({ ...out, status: 'reconciled', replacementToList: true })).toBe('replacement');
  expect(supplierOrderHelpKey({ ...out, status: 'reconciled', stillHere: 1 })).toBe('finished');
  expect(supplierOrderHelpKey({ ...out, status: 'closed' })).toBe('finished');
  expect(supplierOrderHelpKey({ ...out, status: 'shipped', byStore: true, stores: 2, stillHere: 1 })).toBe('store_confirm');
  expect(supplierOrderHelpKey({ ...out, status: 'shipped', byStore: true, stores: 2, confirmed: true, stillHere: 1 })).toBe('still_here');
  expect(supplierOrderHelpKey({ ...out, status: 'receiving', stillHere: 1 })).toBe('still_here');
  // No box at all: never "every box has shipped".
  expect(supplierOrderHelpKey({ ...out, own: 0, status: 'shipped' })).toBe('no_boxes');
  expect(supplierOrderHelpKey({ ...out, own: 0, status: 'closed' })).toBe('finished');
  expect(supplierOrderHelpKey({ ...out, status: 'receiving', delivered: 2 })).toBe('receiving');
  expect(supplierOrderHelpKey({ ...out, status: 'shipped', delivered: 2 })).toBe('delivered');
  expect(supplierOrderHelpKey({ ...out, status: 'shipped', delivered: 1 })).toBe('shipped');
});

test('supplier guides: every text is a complete sentence, every step names what it lights up', () => {
  for (const [HELP, tour] of GUIDES) checkTexts(HELP, tour);
  // The guide quotes the screen's own labels: a renamed button fails here.
  const list = JSON.stringify(SUPPLIER_LIST_HELP) + Object.keys(SUPPLIER_LIST_HELP).map((k) => JSON.stringify(supplierListTour(k))).join('');
  for (const label of ['“+ New shipment”', '“Open shipment”', '“Cancel”', '“How many boxes?”', '“Tag / name”', '“Shoes”', '“Empty shoe boxes”', '“↻ Try again”',
    '“Filling”', '“Labels requested”', '“On its way to us”', '“Receiving”', '“Reconciled”', '“Closed”', '“Upload drop-off receipt”']) expect(list, label).toContain(label);
  const order = JSON.stringify(SUPPLIER_ORDER_HELP) + Object.keys(SUPPLIER_ORDER_HELP).map((k) => JSON.stringify(supplierOrderTour(k))).join('');
  for (const label of ['“← Shipments”', '“+ Add a box”', '“Ask for labels”', '“Cancel the label request”', '“Delete order”', '“Refresh all tracking”', '“Add items”', '“Add boxes”',
    '“Review & close box”', '“Close box for shipment”', '“Reopen to edit”', '“Print manifest”', '“With my prices”', '“Ship label”', '“Print manifest copy”', '“Print label”',
    '“Ready to ship”', '“Shipped ✓”', '“In transit”', '“Delivered ✓”', '“List what you’re sending”', '“Order manifest”', '“📷 Scan the whole-order manifest”',
    '“📋 Paste the whole-order manifest”', '“📋 Paste the store list”', '“Confirm the list”', '“Not confirmed yet”', '“Remove store”', '“+ Receipt (photo / PDF)”',
    '“Store’s own tracking #”', '“Invoice (by store)”', '“Download all labels”', '“Purchase receipt”', '“Drop-off receipt”', '“Please upload it”']) expect(order, label).toContain(label);
});

test('supplier guides: no text speaks of our internal pages, teams, privileges or money a supplier does not see', () => {
  // Every word a supplier could open through "Every situation" or a tour, in one string.
  const all = GUIDES.map(([HELP, tour]) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('')).join('');
  const BANNED = [/\bPH\b/, /\badmins?\b/i, /\bstaff\b/i, /privilege/i, /request_buying|log_buys|see_restock|presell_listings|manage_access|audit_po/, /Check Access/i,
    /\baudit/i, /invoice checked/i, /reconciliation/i, /discrepanc/i, /shortage report/i, /\bmargin\b/i, /\bprofit\b/i, /\bROI\b/, /landed/i, /\bpreset/i, /charged/i,
    /Telegram/i, /Shopify|StockX|Alias|eBay|SHEIN/i, /17TRACK/i, /\bcredits?\b/i, /\b1ID\b/, /\bVIN\b/, /sticker/i, /\bbatch(es)?\b/i, /New Inventory|Inbound|Batches page|Receiving page/,
    /other suppliers?/i, /Kevin|Alex\b/, /database|server|endpoint|API\b/i];
  for (const re of BANNED) expect(all.match(re)?.[0] ?? null, String(re)).toBeNull();
});

// ---- browser ----
const PO = { id: 990301, po_code: 'PO-E2E-GUIDE', status: 'draft', tag_code: 'E2E guide', supplier_name: 'E2E Supplier', supplier_user_id: 1, raised_by: 'supplier',
  order_kind: 'shoes', manifest_scope: 'box', by_store: false, labels_requested_at: null, date_of_purchase: null };
const ROW = { ...PO, box_count: 2, shipped_count: 0, unit_count: 3, dropoff_receipt_count: 0 };
const BOX = (n, over = {}) => ({ id: 990310 + n, po_id: PO.id, box_number: n, status: 'pending', kind: 'label', tracking_number: null, carrier: null, tracking_events: [], ...over });
const LINE = (id, boxId, over = {}) => ({ id, po_id: PO.id, po_box_id: boxId, sku: 'E2E-GUIDE-001', name: 'E2E Guide Shoe', size: '9', qty_expected: 3, unit_cost: 100, tip: null, ...over });
const full = (over = {}) => ({ ok: true, businessName: 'Stickballman12 LLC', shipTo: { name: 'Stickballman12', street: '1 Test St', city: 'Testville', state: 'NY', zip: '10001' },
  po: PO, boxes: [BOX(1), BOX(2)], lines: [LINE(990321, 990311)], stores: [], labelFiles: [], dropoffReceipts: [], ...over });

test('Supplier home: the "?" lights only the cards this supplier has', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'supplier');
  await page.goto('/');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'home');
  await expect(page.locator('[data-guide="sup-card-buying"]')).toHaveCount(0);
  await fab.click();
  const tour = page.getByTestId('page-guide-tour');
  await expect(tour).toContainText('This card opens your shipments.');
  // Purchase Orders, Payout Calculator, How-to: the cards that are not on the screen are skipped.
  await expect(tour).toContainText('1 of 3');
});

test('Outbound Shipments: a list that fails says so with a way to read again, and the "?" follows', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'supplier');
  await page.route('**/api/po/list', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sup-load-failed')).toBeVisible();
  await expect(page.getByTestId('sup-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/po/list');
  await page.route('**/api/po/list', (route) => route.fulfill(json({ ok: true, pos: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('sup-empty')).toBeVisible();
  // The red message of the failed read is gone once the list was read.
  await expect(page.getByTestId('sup-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty');

  // The form: an emptied box count is refused with the reason, never sent as 1.
  let created = 0;
  await page.route('**/api/po/create', (route) => { created += 1; return route.fulfill(json({ ok: false, error: 'not reached' }, 500)); });
  await page.getByRole('button', { name: '+ New shipment' }).click();
  await expect(fab).toHaveAttribute('data-help', 'new');
  await page.getByRole('button', { name: 'Empty shoe boxes' }).click();
  await expect(fab).toHaveAttribute('data-help', 'new_boxes');
  await page.locator('.po-kind-seg .seg-btn').first().click();   // “Shoes” (the label around it names it otherwise)
  await page.locator('.sup-new-check input').check();
  await expect(fab).toHaveAttribute('data-help', 'new_stores');
  await page.locator('.sup-new-check input').uncheck();
  await page.locator('.sup-new-grid input[type="number"]').fill('');
  await page.getByRole('button', { name: 'Open shipment' }).click();
  await expect(page.getByTestId('sup-error')).toContainText('from 1 to 100');
  await expect(fab).toHaveAttribute('data-help', 'new_error');
  expect(created).toBe(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('sup-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty');
});

test('Outbound Shipments: the "?" says when a drop-off receipt is waited for', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'supplier');
  let rows = [ROW];
  await page.route('**/api/po/list', (route) => route.fulfill(json({ ok: true, pos: rows })));
  await page.goto('/orders');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'open');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One card is one shipment.');
  await page.keyboard.press('Escape');
  rows = [{ ...ROW, status: 'receiving', shipped_count: 2 }];
  await page.reload();
  // The warehouse has started: the label no longer says "On its way to us".
  await expect(page.locator('.po-card .po-chip').first()).toHaveText('Receiving');
  await expect(fab).toHaveAttribute('data-help', 'receipt_due');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This shipment has no drop-off receipt yet.');
});

test('One shipment: a shipment that fails to load says so, and the "?" follows the boxes', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'supplier');
  await page.route('**/api/po/list', (route) => route.fulfill(json({ ok: true, pos: [ROW] })));
  let get = json({ ok: false, error: 'Server is down.' }, 500);
  await page.route('**/api/po/get*', (route) => route.fulfill(get));
  await page.goto(`/orders?po=${PO.id}`);
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sup-order-load-failed')).toBeVisible();
  await expect(page.getByTestId('sup-order-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'order_load_error');

  // Read again: nothing is listed yet, so the guide offers the two ways to list.
  get = json(full({ lines: [] }));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('[data-guide="sup-box-open"]')).toHaveCount(2);
  await expect(page.getByTestId('sup-order-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'fill_choice');
  await expect(page.locator('[data-guide="sup-order-manifest"]')).toBeVisible();

  // Lines on a box: the ordinary packing text.
  get = json(full());
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'fill');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  // A scan fired while the guide is open is not swallowed without a word.
  await page.keyboard.type('195866000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('sup-order-error')).toContainText('that scan was not taken');
  await expect(fab).toHaveAttribute('data-help', 'error');


  // Every box closed, no label: ask for labels. Then labels requested. Then a label lands.
  get = json(full({ boxes: [BOX(1, { status: 'packed' }), BOX(2, { status: 'packed' })], lines: [LINE(990321, 990311), LINE(990322, 990312)] }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'ask_labels');
  await expect(page.getByText('Waiting for its shipping label').first()).toBeVisible();
  get = json(full({ po: { ...PO, labels_requested_at: '2026-12-28T15:00:00Z' }, boxes: [BOX(1, { status: 'packed' }), BOX(2)] }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'labels_wait');
  get = json(full({ boxes: [BOX(1, { status: 'packed', tracking_number: '1ZE2EGUIDE0001' }), BOX(2)] }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'ship_ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These finish a closed box.');
});

test('One shipment: the line under the name is true to the boxes, and a store order has its own texts', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'supplier');
  await page.route('**/api/po/list', (route) => route.fulfill(json({ ok: true, pos: [ROW] })));
  await page.route('**/api/po/audit*', (route) => route.fulfill(json({ ok: true, receipts: [] })));
  let get = json(full({ po: { ...PO, status: 'receiving' }, boxes: [BOX(1, { status: 'delivered', tracking_number: '1ZE2EGUIDE0001' }), BOX(2, { status: 'packed' })] }));
  await page.route('**/api/po/get*', (route) => route.fulfill(get));
  await page.goto(`/orders?po=${PO.id}`);
  const fab = page.getByTestId('page-guide');
  // It used to say "All labels shipped … on its way" with a box still here.
  await expect(page.getByTestId('sup-still-here')).toContainText('1 of 2 boxes on this shipment has not shipped yet.');
  await expect(page.getByText('All labels shipped')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'still_here');

  get = json(full({ po: { ...PO, status: 'shipped' }, boxes: [BOX(1, { status: 'in_transit', tracking_number: '1ZE2EGUIDE0001' }), BOX(2, { status: 'shipped', tracking_number: '1ZE2EGUIDE0002' })] }));
  await page.reload();
  await expect(page.getByText('on its way to the warehouse')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'shipped');
  get = json(full({ po: { ...PO, status: 'reconciled' }, boxes: [BOX(1, { status: 'delivered', tracking_number: '1ZE2EGUIDE0001' })] }));
  await page.reload();
  await expect(page.getByText('this batch is reconciled')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'finished');
  // A shipment that is not a draft and has no box at all never says "All labels shipped".
  get = json(full({ po: { ...PO, status: 'shipped' }, boxes: [], lines: [] }));
  await page.reload();
  await expect(page.getByTestId('sup-no-boxes')).toHaveText('No boxes are listed on this shipment.');
  await expect(page.getByText('All labels shipped')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'no_boxes');

  // A store order: no list yet, then a list to confirm, then a label to send to its store.
  const store = { id: 990331, po_id: PO.id, name: 'E2E Store Dallas', declared_units: 3, declared_total: 300, unpriced_lines: 0, box_count: 1 };
  const spo = { ...PO, by_store: true, manifest_scope: 'po' };
  get = json(full({ po: spo, boxes: [], lines: [], stores: [] }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'store_empty');
  const sbox = BOX(1, { po_store_id: store.id });
  get = json(full({ po: spo, boxes: [sbox], lines: [LINE(990341, null, { po_store_id: store.id })], stores: [store] }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'store_confirm');
  await expect(page.getByText('Waiting for its shipping label.')).toBeVisible();
  get = json(full({ po: spo, boxes: [{ ...sbox, tracking_number: '1ZE2EGUIDE0009' }], lines: [LINE(990341, null, { po_store_id: store.id })], stores: [store] }));
  await page.reload();
  await expect(page.getByText('Send this label to E2E Store Dallas')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'store_send');
  // A number the store gave is the store's own label: nothing to send, and the "?" does not say so.
  get = json(full({ po: spo, boxes: [{ ...sbox, tracking_number: 'STORE123', tracking_source: 'store' }], lines: [LINE(990341, null, { po_store_id: store.id })], stores: [store] }));
  await page.reload();
  await expect(page.getByText('E2E Store Dallas ships this box under its own label.')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'store_confirm');
});
