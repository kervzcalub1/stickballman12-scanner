// The "?" guide on Online Orders (docs/context/page-guide.md), and the fixes the scenario QA
// asked for. Pure rules first, then a browser pass for each reader. The browser tests answer
// the list and the order calls themselves, so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { ONLINE_ORDERS_HELP, onlineOrdersHelpKey, onlineOrdersTour, LIST_CAP } from '../src/lib/help/onlineOrders.js';
import { STAGE_LABEL, REFUND_STATES, REASON_LABEL } from '../src/lib/onlineOrders.js';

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

test('online orders guide: the key follows the screen, in priority order', () => {
  const key = onlineOrdersHelpKey;
  const ph = { screen: 'list', canEdit: true, loaded: true, rows: 3, view: 'all' };
  const wh = { screen: 'list', canEdit: false, loaded: true, rows: 3, view: 'expected' };
  // The list.
  expect(key({ screen: 'list' })).toBe('loading');
  expect(key({ screen: 'list', error: true })).toBe('load_error');
  // A read that failed shows no order, whatever was read before.
  expect(key({ ...ph, error: true, capped: true })).toBe('load_error');
  expect(key({ ...ph, rows: 0, q: true, view: 'expected' })).toBe('empty_search');
  for (const [view, k] of [['expected', 'empty_expected'], ['ordered', 'empty_ordered'], ['followup', 'empty_followup'], ['partial', 'empty_partial'], ['cancelled', 'empty_cancelled'], ['all', 'empty']])
    expect(key({ ...ph, rows: 0, view })).toBe(k);
  expect(key({ ...wh, rows: 0, view: 'all' })).toBe('wh_empty');
  expect(key({ ...ph, capped: true, followUps: 2, view: 'followup' })).toBe('capped');
  for (const [view, k] of [['followup', 'ph_followup'], ['ordered', 'ph_ordered'], ['expected', 'ph_expected'], ['partial', 'ph_partial'], ['cancelled', 'ph_cancelled']])
    expect(key({ ...ph, view, followUps: 2 })).toBe(k);
  expect(key({ ...ph, followUps: 2 })).toBe('ph_refunds_waiting');
  expect(key(ph)).toBe('ph_all');
  // The warehouse never gets a text about buttons it does not have.
  for (const [view, k] of [['expected', 'wh_expected'], ['ordered', 'wh_ordered'], ['followup', 'wh_followup'], ['partial', 'wh_other'], ['cancelled', 'wh_other'], ['all', 'wh_all']])
    expect(key({ ...wh, view, followUps: 2 })).toBe(k);

  // One order.
  const one = { screen: 'order', canEdit: true, loaded: true, stage: 'shipped' };
  expect(key({ screen: 'order' })).toBe('order_loading');
  expect(key({ screen: 'order', error: true })).toBe('order_load_error');
  expect(key({ ...one, error: true, chase: true })).toBe('order_refused');
  expect(key({ ...one, chase: true, receiptDiffers: true, parcelLoose: true })).toBe('order_chase');
  expect(key({ ...one, receiptDiffers: true, parcelLoose: true })).toBe('order_receipt_differs');
  expect(key({ ...one, parcelLoose: true })).toBe('order_parcel_loose');
  for (const stage of ['ordered', 'shipped', 'delivered', 'cancelled']) {
    expect(key({ ...one, stage })).toBe(`order_${stage}`);
    expect(key({ ...one, canEdit: false, stage, chase: true, receiptDiffers: true, parcelLoose: true })).toBe(`wh_order_${stage}`);
  }

  // The form: what the person is doing.
  expect(key({ screen: 'form' })).toBe('form_loading');
  expect(key({ screen: 'form', error: true })).toBe('form_load_error');
  expect(key({ screen: 'form', loaded: true, error: true, editing: true })).toBe('form_error');
  expect(key({ screen: 'form', loaded: true, editing: true })).toBe('form_edit');
  expect(key({ screen: 'form', loaded: true })).toBe('form_new');
});

test('online orders guide: every text is a complete sentence, and it quotes the page’s own labels', () => {
  checkTexts(ONLINE_ORDERS_HELP, onlineOrdersTour);
  const all = JSON.stringify(ONLINE_ORDERS_HELP) + Object.keys(ONLINE_ORDERS_HELP).map((k) => JSON.stringify(onlineOrdersTour(k))).join('');
  // A renamed label fails here.
  for (const label of Object.values(STAGE_LABEL)) expect(all, label).toContain(`“${label}”`);
  expect(all).toContain(`“${REFUND_STATES.needs_request}”`);
  expect(all).toContain(`“${REFUND_STATES.refunded}”`);
  expect(all).toContain(`“${REASON_LABEL.not_delivered}”`);
  for (const tab of ['All', 'Expected', 'No tracking yet', 'Refund follow-up', 'Partly cancelled', 'Cancelled']) expect(all, tab).toContain(`“${tab}”`);
  expect(all).toContain(`shows up to ${LIST_CAP} orders`);
  // No warehouse text names a PH-only button.
  for (const [k, h] of Object.entries(ONLINE_ORDERS_HELP)) {
    if (!k.startsWith('wh_')) continue;
    const text = JSON.stringify(h);
    for (const b of ['+ New order', 'Cancel…', 'Mark requested…', 'Refund received…', 'Undo cancel', 'Delete', 'Edit order', 'Save order']) expect(text, `${k}: ${b}`).not.toContain(`“${b}”`);
  }
});

const LINE = { id: 9902011, sku: 'E2E-GUIDE-OO', name: 'E2E Guide Shoe', size: '9', qty: 2, unit_price: 100, each: 100, lineTotal: 200, parts: null,
  cancelled_at: null, cancel_reason: null, refund: null, refund_amount: null };
const ORDER = { id: 990201, store: 'E2E Guide Store', order_number: 'G-1', tracking_number: '1Z999AA10123456784', ordered_on: '2026-12-27',
  coupon: 0, tax: 0, shipping: 0, gc_pct: 0, cashback_pct: 0, note: null, created_by: 'E2E PH', received_at: null, received_by: null,
  lines: [LINE], totals: { units: 2, subtotal: 200, paid: 200, cashback: 0, total: 200 }, stage: 'shipped', receipt_link: { state: 'none' }, same_order: [] };
const GONE = { ...LINE, id: 9902012, qty: 1, each: null, lineTotal: null, cancelled_at: '2026-12-27T15:00:00Z', cancelled_by: 'E2E PH', cancel_reason: 'oot', refund: 'requested', refund_requested_at: '2026-12-27T15:00:00Z' };
const orders = (rows, counts = {}) => json({ ok: true, orders: rows, counts: { needs_request: 0, requested: 0, expected: rows.length, ...counts } });
const one = (order) => json({ ok: true, order, events: [{ id: 1, at: '2026-12-27T15:00:00Z', actor: 'E2E PH', action: 'created', detail: null }], parcels: [], batches: [] });
const LIST = '**/api/online-orders/list*';
const GET = '**/api/online-orders/get*';

test('Online Orders, warehouse: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route(LIST, (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/online-orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('oo-load-failed')).toBeVisible();
  await expect(page.getByTestId('oo-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  // Read again: the warehouse opens on "Expected", and nothing is on its way.
  await page.unroute(LIST);
  await page.route(LIST, (route) => route.fulfill(orders([])));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('oo-empty')).toHaveText('Nothing on its way right now.');
  await expect(fab).toHaveAttribute('data-help', 'empty_expected');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This line says why no order is shown.');
  // "Every situation" holds the full text of each situation.
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: 'No parcel is on its way.' }).click();
  await expect(page.locator('[data-help="empty_expected"].rcn-help-block')).toContainText('“Expected” lists an order from the moment it has a tracking number');
  await page.keyboard.press('Escape');
  // A search that finds nothing on a tab says it looked on that tab only.
  await page.getByLabel('Search online orders').fill('1Z404');
  await expect(page.getByTestId('oo-empty')).toHaveText('Nothing on “Expected” matches “1Z404”. Press “All” to search every order.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.getByLabel('Search online orders').fill('');
  // A parcel on its way: the text is about counting in, and never about recording an order.
  await page.unroute(LIST);
  await page.route(LIST, (route) => route.fulfill(orders([ORDER])));
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.locator('.oo-row')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'wh_all');
  await expect(page.getByRole('button', { name: '+ New order' })).toHaveCount(0);
  // Another tab that fails to load does not leave the first tab's orders under it.
  await page.unroute(LIST);
  await page.route(LIST, (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.getByRole('button', { name: 'Cancelled', exact: true }).click();
  await expect(page.getByTestId('oo-load-failed')).toBeVisible();
  await expect(page.locator('.oo-row')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
});

test('Online Orders, warehouse: a full list says it is cut, and an order with two parcels warns before the count', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const two = { ...ORDER, tracking_number: '1Z999AA10123456784, 1Z999AA10123456785' };
  await page.route(LIST, (route) => route.fulfill(orders(Array.from({ length: LIST_CAP }, (_, i) => ({ ...two, id: 990300 + i })))));
  await page.route(GET, (route) => route.fulfill(one({ ...two, id: 990300 })));
  await page.goto('/online-orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('oo-capped')).toContainText(`This list shows up to ${LIST_CAP} orders.`);
  await expect(fab).toHaveAttribute('data-help', 'capped');
  await page.locator('.oo-row').first().click();
  await expect(page.locator('.oo-stage')).toHaveText('Shipped');
  await expect(fab).toHaveAttribute('data-help', 'wh_order_shipped');
  // The warehouse has no Edit, Cancel or Delete, and its guide lights the count button.
  await expect(page.getByRole('button', { name: 'Edit order' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This records what arrived.');
  // A dialog of the page closes the guide; the dialog says the count cannot be taken back.
  await page.keyboard.press('Escape');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Count it in…' }).click();
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.locator('.form-modal')).toContainText('This order comes in 2 parcels. Count it in only when every parcel is here');
});

test('Online Orders, PH: a refund that is traced hides Delete, and the "?" says what to chase', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const chased = { ...ORDER, lines: [LINE, GONE] };
  await page.route(LIST, (route) => route.fulfill(orders([chased], { requested: 1 })));
  let got = one(ORDER);
  await page.route(GET, (route) => route.fulfill(got));
  await page.goto('/ph/online-orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.oo-row')).toContainText('1 refund to chase');
  await expect(fab).toHaveAttribute('data-help', 'ph_refunds_waiting');
  await page.getByRole('button', { name: /^Refund follow-up/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'ph_followup');
  // No refund on the order yet: Delete is offered.
  await page.locator('.oo-row').first().click();
  await expect(fab).toHaveAttribute('data-help', 'order_shipped');
  await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
  // A refund was asked for: the server would refuse the delete, so the button is gone.
  got = one(chased);
  await page.reload();
  await expect(page.locator('.oo-gone-row')).toContainText('waiting');
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'order_chase');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These pairs are not coming, and this is where their money stands.');
});

test('Online Orders, PH: the form has its own guide, and “Back” asks before it throws typed work away', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route(LIST, (route) => route.fulfill(orders([])));
  await page.route('**/api/online-orders/save', (route) => route.fulfill(json({ ok: false, error: 'Line 1 needs a SKU and a size.' }, 400)));
  await page.goto('/ph/online-orders');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'empty');
  await page.getByRole('button', { name: '+ New order' }).click();
  await expect(fab).toHaveAttribute('data-help', 'form_new');
  // Nothing typed: Back leaves without a question.
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.locator('.oo-form').getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.oo-form')).toHaveCount(0);
  expect(asked.length).toBe(0);
  // Something typed: Back asks, and "Cancel" keeps the form and what is in it.
  await page.getByRole('button', { name: '+ New order' }).click();
  await page.getByPlaceholder('Nike.com, Foot Locker…').fill('E2E Guide Store');
  await page.locator('.oo-form').getByRole('button', { name: 'Back', exact: true }).click();
  expect(asked.length).toBe(1);
  expect(asked[0]).toContain('not saved yet');
  await expect(page.getByPlaceholder('Nike.com, Foot Locker…')).toHaveValue('E2E Guide Store');
  // A refused save stays on the screen in red, and the "?" turns to it.
  await page.getByRole('button', { name: 'Save order' }).click();
  await expect(page.getByTestId('oo-form-error')).toHaveText('Line 1 needs a SKU and a size.');
  await expect(fab).toHaveAttribute('data-help', 'form_error');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This message says why the order was not saved.');
});
