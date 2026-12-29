// The "?" guide on Receipts and the Buy Log (docs/context/page-guide.md), and the fixes the
// scenario QA asked for. Pure rules first, then a browser pass on each page. The browser tests
// answer the pages' calls themselves, so they do not depend on the local data (and not on the
// mailbox reader, which this machine cannot load).
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { RECEIPTS_HELP, RECEIPTS_CAP, receiptsHelpKey, receiptsTour, receiptsHelpFor, receiptsTourFor } from '../src/lib/help/receipts.js';
import { BUY_LOG_HELP, buyLogHelpKey, buyLogTour, buyLogReader, buyLogHelpFor, buyLogTourFor } from '../src/lib/help/buyLog.js';
import { PAY_LABEL, RECV_LABEL, shapeBuy } from '../src/lib/buyLog.js';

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

test('receipts guide: the key follows the screen, in priority order', () => {
  const on = { box: 'on' };
  const list = { loaded: true, rows: 4, check: on };
  expect(receiptsHelpKey({})).toBe('loading');
  expect(receiptsHelpKey({ error: true })).toBe('load_error');
  // What the person is doing wins over everything the list says.
  expect(receiptsHelpKey({ error: true, check: { ...on, picking: true, pressErr: true }, emails: true })).toBe('picking_date');
  expect(receiptsHelpKey({ ...list, error: true, emails: true })).toBe('emails_open');
  expect(receiptsHelpKey({ ...list, error: true, check: { ...on, pressErr: true } })).toBe('error');
  expect(receiptsHelpKey({ ...list, check: { ...on, pressErr: true, rejected: true } })).toBe('check_error');
  expect(receiptsHelpKey({ ...list, check: { ...on, rejected: true, mailErr: true } })).toBe('rejected');
  expect(receiptsHelpKey({ ...list, check: { ...on, mailErr: true, checking: true } })).toBe('mail_error');
  expect(receiptsHelpKey({ ...list, check: { box: 'failed' }, capped: true })).toBe('check_failed');
  expect(receiptsHelpKey({ ...list, rows: 0, filtered: true, check: { ...on, checking: true } })).toBe('empty_filters');
  expect(receiptsHelpKey({ ...list, rows: 0, check: { ...on, checking: true } })).toBe('checking');
  expect(receiptsHelpKey({ ...list, rows: 0, check: { box: 'off' } })).toBe('empty_no_check');
  expect(receiptsHelpKey({ ...list, rows: 0 })).toBe('empty');
  expect(receiptsHelpKey({ ...list, capped: true, check: { ...on, early: true }, unassigned: true })).toBe('capped');
  expect(receiptsHelpKey({ ...list, check: { ...on, early: true }, unassigned: true })).toBe('early');
  // Only an admin is told to set the buyer.
  expect(receiptsHelpKey({ ...list, unassigned: true, isAdmin: true })).toBe('unassigned_admin');
  expect(receiptsHelpKey({ ...list, unassigned: true })).toBe('unassigned');
  expect(receiptsHelpKey(list)).toBe('ready');
});

test('buy log guide: the key follows the screen, in priority order', () => {
  const list = { view: 'list', loaded: true, rows: 3 };
  expect(buyLogHelpKey({ view: 'list' })).toBe('loading');
  expect(buyLogHelpKey({ view: 'list', error: true })).toBe('load_error');
  expect(buyLogHelpKey({ ...list, error: true, capped: true })).toBe('error');
  expect(buyLogHelpKey({ ...list, rows: 0, filtered: true, canEdit: true })).toBe('empty_filters');
  expect(buyLogHelpKey({ ...list, rows: 0, canEdit: true })).toBe('empty');
  // The warehouse has no "＋ New order": its empty text does not send it there.
  expect(buyLogHelpKey({ ...list, rows: 0, canAll: true })).toBe('empty_read_only');
  expect(buyLogHelpKey({ ...list, capped: true, canEdit: true })).toBe('capped');
  expect(buyLogHelpKey({ ...list, canAll: true })).toBe('list_read_only');
  expect(buyLogHelpKey({ ...list, canEdit: true })).toBe('list_supplier');
  expect(buyLogHelpKey({ ...list, canEdit: true, canAll: true })).toBe('list');

  const order = { view: 'order', editable: true, payState: 'paid', receiving: 'received' };
  expect(buyLogHelpKey({ view: 'order', loadFailed: true })).toBe('order_load_error');
  expect(buyLogHelpKey({ view: 'order', loading: true })).toBe('order_loading');
  expect(buyLogHelpKey({ ...order, camera: true, proofOpen: true, error: true, dirty: true })).toBe('camera');
  expect(buyLogHelpKey({ ...order, proofOpen: true, error: true, dirty: true })).toBe('proof_open');
  expect(buyLogHelpKey({ ...order, error: true, stale: true, scanBad: true, dirty: true })).toBe('order_error');
  expect(buyLogHelpKey({ ...order, stale: true, scanBad: true, dirty: true })).toBe('order_stale');
  expect(buyLogHelpKey({ ...order, scanBad: true, dirty: true })).toBe('scan_bad');
  expect(buyLogHelpKey({ view: 'order', isNew: true, editable: true, canAll: true, dirty: true })).toBe('new_staff');
  expect(buyLogHelpKey({ view: 'order', isNew: true, editable: true })).toBe('new');
  expect(buyLogHelpKey({ view: 'order', isNew: true, canAll: true })).toBe('new_read_only');
  expect(buyLogHelpKey({ ...order, dirty: true, payState: 'over' })).toBe('unsaved');
  // The warehouse never gets a text about buttons it does not have.
  expect(buyLogHelpKey({ ...order, editable: false, payState: 'over', receiving: 'no_po' })).toBe('order_read_only');
  expect(buyLogHelpKey({ ...order, payState: 'over', noProof: true })).toBe('overpaid');
  expect(buyLogHelpKey({ ...order, payState: 'part', noProof: true })).toBe('no_proof');
  for (const payState of ['unpaid', 'part']) expect(buyLogHelpKey({ ...order, payState, receiving: 'no_po' })).toBe('to_pay');
  expect(buyLogHelpKey({ ...order, receiving: 'over' })).toBe('over_received');
  expect(buyLogHelpKey({ ...order, receiving: 'no_po' })).toBe('no_po');
  for (const receiving of ['not_shipped', 'shipped', 'part', 'received']) expect(buyLogHelpKey({ ...order, receiving })).toBe('order');
});

test('both guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(RECEIPTS_HELP, receiptsTour);
  checkTexts(BUY_LOG_HELP, buyLogTour);
  // The guide says the real size of the cut list.
  expect(JSON.stringify(RECEIPTS_HELP.capped)).toContain(String(RECEIPTS_CAP));
  // The guide quotes the page's own labels: a renamed label fails here.
  const all = JSON.stringify(BUY_LOG_HELP) + JSON.stringify(buyLogTour('order')) + JSON.stringify(buyLogTour('list'));
  for (const label of [...Object.values(PAY_LABEL), ...Object.values(RECV_LABEL)]) expect(all, label).toContain(`“${label}”`);
});

// “Every situation” lists every key of the help object a mount is given: each reader gets its own.
test('each reader gets only its own texts: no staff words for a supplier, no “＋ New order” for the warehouse, no admin entries for the rest', () => {
  const words = (help, tour) => JSON.stringify(help) + Object.keys(help).map((k) => JSON.stringify(tour(k))).join('');
  for (const reader of ['staff', 'supplier', 'read', 'none']) checkTexts(buyLogHelpFor(reader), buyLogTourFor(reader));
  expect(buyLogReader(true, undefined)).toBe('supplier');
  expect(buyLogReader(false, undefined)).toBe('none');
  expect(buyLogReader(false, { edit: true, all: true })).toBe('staff');
  expect(buyLogReader(false, { edit: false, all: true })).toBe('read');
  // Every key the key function can return for a reader is in that reader's object.
  const states = (o) => [{ view: 'list' }, { view: 'list', error: true }, { view: 'list', loaded: true, error: true, rows: 1 }, { view: 'list', loaded: true, rows: 0, filtered: true }, { view: 'list', loaded: true, rows: 0 },
    { view: 'list', loaded: true, rows: 1, capped: true }, { view: 'list', loaded: true, rows: 1 }, { view: 'order', loadFailed: true }, { view: 'order', loading: true }, { view: 'order', stale: true },
    { view: 'order', isNew: true }, { view: 'order', payState: 'over' }, { view: 'order', noProof: o.editable, payState: 'part' }, { view: 'order', payState: 'unpaid' }, { view: 'order', receiving: 'over', payState: 'paid' },
    { view: 'order', receiving: 'no_po', payState: 'paid' }, { view: 'order', receiving: 'received', payState: 'paid' },
    ...(o.editable ? [{ view: 'order', camera: true }, { view: 'order', proofOpen: true }, { view: 'order', error: true }, { view: 'order', scanBad: true }, { view: 'order', dirty: true }] : [])].map((x) => ({ ...x, ...o }));
  for (const [reader, o] of [['staff', { canEdit: true, canAll: true, editable: true }], ['supplier', { canEdit: true, canAll: false, editable: true }], ['read', { canEdit: false, canAll: true, editable: false }]])
    for (const st of states(o)) expect(Object.keys(buyLogHelpFor(reader)), `${reader}: ${buyLogHelpKey(st)}`).toContain(buyLogHelpKey(st));
  for (const k of ['loading', 'load_error', 'order_loading', 'order_load_error']) expect(Object.keys(buyLogHelpFor('none'))).toContain(k);

  const sup = words(buyLogHelpFor('supplier'), buyLogTourFor('supplier'));
  for (const w of ['Whose order', 'Pick the supplier', '“Remove”', 'Keep a buy log', 'for a supplier', 'every supplier', 'cannot change']) expect(sup, w).not.toContain(w);
  for (const k of ['list', 'list_read_only', 'new_staff', 'new_read_only', 'order_read_only', 'empty_read_only']) expect(Object.keys(buyLogHelpFor('supplier')), k).not.toContain(k);
  const read = words(buyLogHelpFor('read'), buyLogTourFor('read'));
  for (const w of ['＋ New order', '“Remove”', '“＋ Add”', 'Whose order', 'Save changes', 'Save the order', 'Delete this order', 'Record payment', '“Link”']) expect(read, w).not.toContain(w);
  // The staff still get theirs.
  const staff = words(buyLogHelpFor('staff'), buyLogTourFor('staff'));
  for (const w of ['Whose order', '“Remove”', '＋ New order']) expect(staff, w).toContain(w);

  checkTexts(receiptsHelpFor(true), receiptsTourFor(true));
  checkTexts(receiptsHelpFor(false), receiptsTourFor(false));
  expect(Object.keys(receiptsHelpFor(false))).not.toContain('emails_open');
  expect(Object.keys(receiptsHelpFor(false))).not.toContain('unassigned_admin');
  const rest = words(receiptsHelpFor(false), receiptsTourFor(false));
  for (const w of ['Whose address', '“Add”', '“Remove”', 'Purchase emails', 'Hide purchase emails']) expect(rest, w).not.toContain(w);
  expect(Object.keys(receiptsHelpFor(true))).toEqual(expect.arrayContaining(['emails_open', 'unassigned_admin']));
});

// ───────────────────────────── Receipts ─────────────────────────────
const RECEIPT = { id: 990201, received_at: '2026-12-28T15:00:00Z', folder: 'INBOX', mailbox: 'orders@example.com', store: 'nike', store_name: 'Nike', city: 'Lancaster', state: 'PA', zip: '17602',
  order_number: 'E2E-GUIDE-1', total: '120.00', pairs: 1, buyer_user_id: null, buyer_name: null, cart_id: null, online_order_ids: [] };
const receipts = (rows) => json({ ok: true, rows, byBuyer: rows.length ? [{ buyer_user_id: null, name: 'Unassigned', receipts: rows.length, total: '120.00' }] : [], stores: ['nike'], states: ['PA'] });
const SWEEP = { ok: true, configured: true, direct: false, last: { at: '2026-12-28T14:00:00Z', by: 'E2E PH' }, nearCap: [], folders: [], rejected: null, running: false, reading: null, done: null };

test('Receipts: a list and a mailbox check that fail say so with a way to read again, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/receipts/list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load receipts.' }, 500)));
  await page.route('**/api/receipts/sweep', (route) => route.fulfill(json({ ok: false, error: 'Down.' }, 500)));
  await page.goto('/receipts');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rc-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('rc-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  // The check box never says "Never checked" for a status it could not read.
  await expect(page.getByTestId('rc-check-failed')).toContainText('The mailbox check was not loaded.');
  await expect(page.getByText('Never checked')).toHaveCount(0);

  await page.unroute('**/api/receipts/list*');
  await page.route('**/api/receipts/list*', (route) => route.fulfill(receipts([RECEIPT])));
  await page.getByTestId('rc-load-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.rc-table tbody tr')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'check_failed');
  await page.unroute('**/api/receipts/sweep');
  await page.route('**/api/receipts/sweep', (route) => route.fulfill(json(SWEEP)));
  await page.getByTestId('rc-check-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByRole('button', { name: '↻ Check mailboxes' })).toBeVisible();
  // The warehouse cannot set a buyer: its text sends it to an admin.
  await expect(fab).toHaveAttribute('data-help', 'unassigned');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This receipt has no buyer.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'From a date…' }).click();
  await expect(fab).toHaveAttribute('data-help', 'picking_date');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(fab).toHaveAttribute('data-help', 'unassigned');
  // The receipt dialog closes an open guide.
  await page.locator('.rc-table tbody tr').first().click();
  await expect(page.getByRole('dialog', { name: 'Receipt' })).toBeVisible();
});

test('Receipts: an empty list never points at a button that is not there, and a cut list says so', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  let rows = [];
  await page.route('**/api/receipts/list*', (route) => (new URL(route.request().url()).searchParams.get('id')
    ? route.fulfill(json({ ok: true, receipt: { ...RECEIPT, buyer_user_id: 4242, buyer_name: 'E2E Gone Buyer', buyer_source: 'manual', assigned_by: 'Alex', items: [], recipients: {}, warnings: [] } }))
    : route.fulfill(receipts(rows))));
  await page.route('**/api/receipts/sweep', (route) => route.fulfill(json({ ...SWEEP, configured: false })));
  await page.route('**/api/purchase-emails*', (route) => route.fulfill(json({ ok: true, emails: [], people: [{ id: 7, name: 'E2E Someone', role: 'ph_team' }] })));
  await page.goto('/receipts');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rc-empty')).toContainText('Mailbox checks are not set up on this server');
  await expect(page.getByText('Check mailboxes')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty_no_check');

  rows = Array.from({ length: RECEIPTS_CAP }, (_, i) => ({ ...RECEIPT, id: 990300 + i, order_number: `E2E-CUT-${i}`, buyer_user_id: 4242, buyer_name: 'E2E Gone Buyer' }));
  await page.getByLabel('Search receipts').fill('E2E-CUT');
  await expect(page.getByTestId('rc-capped')).toContainText(`up to ${RECEIPTS_CAP} receipts`);
  await expect(fab).toHaveAttribute('data-help', 'capped');
  // An admin opens the purchase emails: the text is about that box.
  await page.getByRole('button', { name: 'Purchase emails' }).click();
  await expect(fab).toHaveAttribute('data-help', 'emails_open');
  await page.getByRole('button', { name: 'Hide purchase emails' }).click();
  // A buyer who is not in the picker's list is still shown as the buyer, never as "Unassigned".
  await page.locator('.rc-table tbody tr').first().click();
  await expect(page.getByRole('dialog', { name: 'Receipt' }).getByLabel('Buyer').locator('option:checked')).toHaveText('E2E Gone Buyer');
});

// ───────────────────────────── Buy Log ─────────────────────────────
const BUY = shapeBuy({ id: 990401, supplier_user_id: 55, supplier_name: 'E2E Guide Supplier', store: 'Nike Factory Store', order_number: 'N-1', ordered_on: '2026-12-27',
  note: '', created_by: 'E2E PH', created_at: '2026-12-27T15:00:00Z', lines: [{ id: 1, sku: 'E2E-GUIDE-BL', name: 'E2E Guide Shoe', size: '', qty: 2, unit_cost: 50 }], payments: [], pos: [], shipped: [], received: [] });
const READ = { edit: false, pay: false, unpay: false, proofNeeded: false, all: true };
const STAFF = { edit: true, pay: true, unpay: true, proofNeeded: false, all: true };

test('Buy Log: the warehouse reads; a failed list says so, an empty one does not point at a button it lacks, a cut one says so', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/buy-log/list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load the buy log.' }, 500)));
  await page.goto('/buy-log');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('bl-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('bl-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');

  let body = { ok: true, buys: [], can: READ, limit: 500 };
  await page.unroute('**/api/buy-log/list*');
  await page.route('**/api/buy-log/list*', (route) => route.fulfill(json(body)));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('bl-empty')).toHaveText('No orders yet. A supplier or the PH team enters them.');
  await expect(page.getByText('New order')).toHaveCount(0);
  await expect(page.getByText('you cannot change them')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'empty_read_only');

  // A search: the server answers with as many orders as one read returns.
  body = { ok: true, buys: [BUY], can: READ, limit: 1 };
  await page.getByLabel('Search the buy log').fill('E2E-GUIDE');
  await expect(page.getByTestId('bl-capped')).toContainText('older ones may be missing');
  await expect(fab).toHaveAttribute('data-help', 'capped');
  body = { ok: true, buys: [BUY], can: READ, limit: 2000 };
  await page.getByLabel('Search the buy log').fill('E2E-GUIDE-BL');
  await expect(page.getByTestId('bl-capped')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'list_read_only');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One line is one order.');
});

test('Buy Log: on an order, a refused payment is said in the Payments card, typing is not thrown away, and a scan under the guide is reported', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/buy-log/list*', (route) => (new URL(route.request().url()).searchParams.get('id')
    ? route.fulfill(json({ ok: true, buy: BUY, can: STAFF, pos: [] }))
    : route.fulfill(json({ ok: true, buys: [BUY], can: STAFF, suppliers: [], limit: 500 }))));
  await page.route('**/api/buy-log/action', (route) => route.fulfill(json({ ok: false, error: 'How much was paid? Enter an amount above $0.' }, 400)));
  await page.goto('/ph/buy-log');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'list');
  await page.locator('.bl-row').first().click();
  await expect(page.locator('.bl-title')).toContainText('BL-990401');
  await expect(fab).toHaveAttribute('data-help', 'to_pay');

  // A payment that is refused: the red message is in the Payments card, where the button is.
  await page.getByLabel('Amount paid').fill('20');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.locator('[data-guide="bl-payments"]').getByTestId('bl-order-error')).toContainText('How much was paid?');
  await expect(page.locator('[data-guide="bl-order"]').getByTestId('bl-order-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'order_error');
  await expect(page.getByLabel('Amount paid')).toHaveValue('20');

  // A typed payment is not thrown away without asking: "← All orders" and "← Home" both ask.
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.getByRole('button', { name: '← All orders' }).click();
  await page.getByRole('button', { name: '← Home' }).click();
  expect(asked).toEqual(['Leave without saving your changes?', 'Leave without saving your changes?']);
  await expect(page.locator('.bl-title')).toContainText('BL-990401');

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('195866000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('bl-scan-note')).toContainText('that scan was not taken');
});

test('Buy Log: `?new=1` shows no form until the page knows who is reading, and the warehouse then gets boxes it cannot type in', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/buy-log/list*', async (route) => { await held; return route.fulfill(json({ ok: true, buys: [], can: READ, limit: 500 })); });
  await page.goto('/buy-log?new=1');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('bl-loading')).toBeVisible();
  await expect(page.getByLabel('Store')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'loading');
  release();
  await expect(page.getByLabel('Store')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save the order' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'new_read_only');
  // “Every situation” holds only the warehouse's texts.
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('dialog', { name: 'Every situation' })).not.toContainText('for a supplier');
  await expect(page.getByRole('dialog', { name: 'Every situation' })).toContainText('This account cannot enter an order.');
});
