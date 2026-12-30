// The "?" guide on Orders to Ship and Order Ledger (docs/context/page-guide.md), and the fixes the
// scenario QA asked for. Pure rules first, then a browser pass on each page. The browser tests
// answer /api/orders-to-ship and /api/order-ledger themselves: they do not depend on the local
// data, and they never reach Shopify or a marketplace.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { ORDERS_TO_SHIP_HELP_ADMIN, ORDERS_TO_SHIP_HELP_WAREHOUSE, ordersToShipHelpFor, ordersToShipHelpKey, ordersToShipTour, ordersToShipTourFor } from '../src/lib/help/ordersToShip.js';
import { ORDER_LEDGER_HELP, orderLedgerHelpKey, orderLedgerTour } from '../src/lib/help/orderLedgerPage.js';
import { CANCEL_REASONS, EXCEPTION_WORDS } from '../src/lib/orderLedger.js';
import { DIFF_FILTER_WORDS } from '../src/lib/ledgerShopifyDiff.js';
import { VERDICT_LABEL, NEEDS_PERSON, RECHECK_DAYS, LOOKBACK_DAYS } from '../src/lib/ledgerGoat.js';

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

// ── Pure ──
const OTS_CASES = [
  [{}, 'loading'],
  [{ error: true }, 'load_error'],
  // THE SWITCH: with no start nothing else is said, whatever else is set.
  [{ loaded: true, started: false, on: false, saveError: true, cancelling: true, done: true, late: 2 }, 'not_started'],
  [{ loaded: true, started: true, on: true, saveError: true, cancelling: true, error: true, all: 3, rows: 3 }, 'cancel_failed'],
  [{ loaded: true, started: true, on: true, cancelling: true, error: true, done: true, all: 3, rows: 3, late: 1 }, 'cancelling'],
  [{ loaded: true, started: true, on: true, error: true, done: true, all: 3, rows: 3 }, 'refresh_error'],
  [{ loaded: true, started: true, on: false, done: true, all: 0, rows: 0 }, 'done'],
  [{ loaded: true, started: true, on: false, all: 3, rows: 3, late: 1 }, 'off'],
  [{ loaded: true, started: true, on: true, all: 0, rows: 0 }, 'empty'],
  [{ loaded: true, started: true, on: true, all: 3, rows: 0 }, 'no_match'],
  [{ loaded: true, started: true, on: true, all: 900, rows: 900, capped: true, late: 5 }, 'capped'],
  [{ loaded: true, started: true, on: true, all: 3, rows: 3, late: 1, soon: 1 }, 'late'],
  [{ loaded: true, started: true, on: true, all: 3, rows: 3, soon: 1 }, 'soon'],
  [{ loaded: true, started: true, on: true, all: 3, rows: 3 }, 'ready'],
];
test('orders to ship guide: the key follows the screen, in priority order, and every key exists for both readers', () => {
  for (const [state, key] of OTS_CASES) expect(ordersToShipHelpKey(state), JSON.stringify(state)).toBe(key);
  const reachable = [...new Set(OTS_CASES.map(([, k]) => k))].sort();
  for (const help of [ORDERS_TO_SHIP_HELP_ADMIN, ORDERS_TO_SHIP_HELP_WAREHOUSE]) expect(Object.keys(help).sort()).toEqual(reachable);
  expect(ordersToShipHelpFor(true)).toBe(ORDERS_TO_SHIP_HELP_ADMIN);
  expect(ordersToShipHelpFor(false)).toBe(ORDERS_TO_SHIP_HELP_WAREHOUSE);
});

const started = { loaded: true, enabled: true, started: true };
const OL_CASES = [
  [{}, 'loading'],
  [{ error: true }, 'load_error'],
  // THE SWITCH: off, then not started. No started-state text before the start.
  [{ loaded: true, enabled: false, started: false, exceptions: 2, lookup: { sizes: 3 } }, 'off'],
  [{ loaded: true, enabled: false, started: true, exceptions: 2, error: true }, 'off'],
  [{ loaded: true, enabled: true, started: false, exceptions: 2, lookup: { sizes: 3, oversold: true }, catchupStopped: true, error: true }, 'not_started'],
  [{ loaded: true, enabled: false, started: false, confirm: true, otsCancelling: true, actError: true }, 'off'],   // off outranks what is being done
  [{ loaded: true, enabled: true, started: false, confirm: true }, 'confirm_start'],
  [{ loaded: true, enabled: true, started: false, confirm: true, actError: true }, 'confirm_start'],
  [{ ...started, confirm: true }, 'ready'],                      // a confirm cannot be open once started
  [{ ...started, otsSaveError: true, otsCancelling: true, actError: true, error: true }, 'cancel_failed'],
  [{ ...started, otsCancelling: true, actError: true, error: true }, 'cancelling'],
  [{ ...started, actError: true, error: true, exceptions: 1 }, 'act_error'],
  [{ ...started, error: true, deskError: true, catchupStopped: true }, 'refresh_error'],
  [{ ...started, deskError: true, catchupStopped: true, lookup: { sizes: 2 } }, 'desk_error'],
  [{ ...started, catchupStopped: true, lookupError: true, lookup: { sizes: 2 } }, 'catchup_stopped'],
  [{ ...started, lookupError: true, exceptions: 1 }, 'lookup_error'],
  [{ ...started, lookup: { sizes: 0 }, exceptions: 1 }, 'lookup_empty'],
  [{ ...started, lookup: { sizes: 2, oversold: true }, exceptions: 1 }, 'oversold'],
  [{ ...started, lookup: { sizes: 2, oversold: false }, exceptions: 1 }, 'lookup'],
  [{ ...started, exceptions: 1, notes: 1, readingProblem: true, noOrder: 1, unmatched: 1 }, 'exceptions'],
  [{ ...started, notes: 1, readingProblem: true, noOrder: 1, unmatched: 1 }, 'notes'],
  [{ ...started, readingProblem: true, noOrder: 1, unmatched: 1 }, 'reading_problem'],
  [{ ...started, noOrder: 1, unmatched: 1 }, 'no_order'],
  [{ ...started, unmatched: 1 }, 'unmatched'],
  // The two sections (#609). Their failed buttons are "doing"; their failed reads are errors;
  // a narrowed list or a read in progress is what the admin is doing; what they found comes lower.
  [{ ...started, actError: true, diff: { loaded: true, actError: true }, goat: { loaded: true, actError: true } }, 'act_error'],
  [{ ...started, error: true, diff: { loaded: true, actError: true }, goat: { loaded: true, actError: true } }, 'diff_act_error'],
  [{ ...started, error: true, goat: { loaded: true, actError: true }, diff: { error: true } }, 'goat_act_error'],
  [{ ...started, lookupError: true, diff: { error: true }, goat: { error: true } }, 'lookup_error'],
  [{ ...started, diff: { error: true }, goat: { error: true }, lookup: { sizes: 2 } }, 'diff_error'],
  [{ ...started, goat: { loaded: true, error: true, running: true }, lookup: { sizes: 2 } }, 'goat_error'],
  [{ ...started, lookup: { sizes: 2 }, goat: { loaded: true, running: true } }, 'lookup'],
  [{ ...started, goat: { loaded: true, running: true, needs: 2 }, diff: { loaded: true, running: true }, exceptions: 1 }, 'goat_checking'],
  [{ ...started, diff: { loaded: true, running: true, narrowed: true, count: 0 }, exceptions: 1 }, 'diff_reading'],
  [{ ...started, diff: { loaded: true, narrowed: true, count: 0, differ: 9 }, exceptions: 1 }, 'diff_no_match'],
  [{ ...started, diff: { loaded: true, narrowed: true, count: 4, differ: 9 }, exceptions: 1 }, 'diff_narrowed'],
  // Old or missing Shopify figures outrank a narrowed list: the warning must not hide behind a search.
  [{ ...started, diff: { loaded: true, narrowed: true, count: 4, differ: 9, stale: true }, exceptions: 1 }, 'diff_stale'],
  [{ ...started, diff: { loaded: true, narrowed: true, count: 0, never: true }, exceptions: 1 }, 'diff_never'],
  // A check that did not finish outranks its own list of orders.
  [{ ...started, goat: { loaded: true, needs: 2, problem: true } }, 'goat_problem'],
  [{ ...started, goat: { loaded: true, needs: 2 }, readingProblem: true, noOrder: 1 }, 'goat_needs'],
  [{ ...started, notes: 1, goat: { loaded: true, needs: 2, problem: true } }, 'notes'],
  [{ ...started, goat: { loaded: true, needs: 2, problem: true }, readingProblem: true, noOrder: 1 }, 'goat_problem'],
  [{ ...started, goat: { loaded: true, problem: true }, readingProblem: true, noOrder: 1 }, 'goat_problem'],
  [{ ...started, noOrder: 1, diff: { loaded: true, never: true, differ: 3 } }, 'no_order'],
  [{ ...started, diff: { loaded: true, never: true, stale: true, differ: 3 }, unmatched: 1 }, 'diff_never'],
  [{ ...started, diff: { loaded: true, stale: true, differ: 3 }, unmatched: 1 }, 'diff_stale'],
  [{ ...started, diff: { loaded: true, differ: 3, count: 3 }, unmatched: 1 }, 'diff_differs'],
  [{ ...started, diff: { loaded: true, differ: 0, count: 0 }, goat: { loaded: true, needs: 0 }, unmatched: 1 }, 'unmatched'],
  // Before the start, and where recording is off, the page-level text wins over both sections.
  [{ loaded: true, enabled: true, started: false, diff: { loaded: true, running: true, narrowed: true, differ: 3, stale: true }, goat: { loaded: true, needs: 2, error: true, running: true, problem: true } }, 'not_started'],
  // … except a button of a section that just failed: that is what the admin is doing (both sections work before the start).
  [{ loaded: true, enabled: true, started: false, diff: { loaded: true, actError: true } }, 'diff_act_error'],
  [{ loaded: true, enabled: true, started: false, goat: { loaded: true, actError: true } }, 'goat_act_error'],
  [{ loaded: true, enabled: false, started: true, diff: { loaded: true, actError: true }, goat: { loaded: true, actError: true } }, 'off'],
  [started, 'ready'],
  [{ ...started, tab: 'overview', exceptions: 1 }, 'exceptions'],
];
test('order ledger guide: the key follows the screen, in priority order, and every reachable key exists', () => {
  for (const [state, key] of OL_CASES) expect(orderLedgerHelpKey(state), JSON.stringify(state)).toBe(key);
  expect(Object.keys(ORDER_LEDGER_HELP).sort()).toEqual([...new Set(OL_CASES.map(([, k]) => k))].sort());
});

test('order ledger guide: a tab this guide does not know falls back safely', () => {
  // Page-wide truths are still answered …
  expect(orderLedgerHelpKey({ tab: 'something-new' })).toBe('loading');
  expect(orderLedgerHelpKey({ tab: 'something-new', error: true })).toBe('load_error');
  expect(orderLedgerHelpKey({ tab: 'something-new', loaded: true, enabled: false })).toBe('off');
  expect(orderLedgerHelpKey({ tab: 'something-new', loaded: true, enabled: true, started: false, confirm: true })).toBe('not_started');
  // … and nothing about a card that may not be on that tab.
  expect(orderLedgerHelpKey({ ...started, tab: 'something-new', otsCancelling: true, otsSaveError: true, actError: true, error: true, deskError: true,
    lookup: { sizes: 2, oversold: true }, exceptions: 3, notes: 1, noOrder: 1, unmatched: 1,
    diff: { loaded: true, actError: true, error: true, running: true, narrowed: true, differ: 3 }, goat: { loaded: true, actError: true, error: true, running: true, needs: 2, problem: true } })).toBe('ready');
  expect(orderLedgerHelpKey({ ...started, tab: 42 })).toBe('ready');
  // An unknown key gets the ordinary tour, never a crash.
  expect(orderLedgerTour('no-such-key')).toEqual(orderLedgerTour('ready'));
  expect(ordersToShipTour('no-such-key')).toEqual(ordersToShipTour('ready'));
  expect(ordersToShipTourFor(false)('no-such-key')).toEqual(ordersToShipTourFor(false)('ready'));
  // Every tour opens with the situation's own text.
  for (const [k, h] of Object.entries(ORDER_LEDGER_HELP)) expect(orderLedgerTour(k)[0].title, k).toBe(h.title);
  for (const [k, h] of Object.entries(ORDERS_TO_SHIP_HELP_WAREHOUSE)) expect(ordersToShipTourFor(false)(k)[0].points, k).toContain(h.steps[0]);
});

test('both guides: every text is a complete sentence, labels are quoted as the screen shows them, and the warehouse gets no admin words', () => {
  checkTexts(ORDERS_TO_SHIP_HELP_ADMIN, ordersToShipTour);
  checkTexts(ORDERS_TO_SHIP_HELP_WAREHOUSE, ordersToShipTourFor(false));
  checkTexts(ORDER_LEDGER_HELP, orderLedgerTour);
  const tours = (tour, help) => Object.keys(help).map((k) => JSON.stringify(tour(k))).join(' ');
  const ots = JSON.stringify(ORDERS_TO_SHIP_HELP_ADMIN) + tours(ordersToShipTour, ORDERS_TO_SHIP_HELP_ADMIN);
  const wh = JSON.stringify(ORDERS_TO_SHIP_HELP_WAREHOUSE) + tours(ordersToShipTourFor(false), ORDERS_TO_SHIP_HELP_WAREHOUSE);
  const ol = JSON.stringify(ORDER_LEDGER_HELP) + tours(orderLedgerTour, ORDER_LEDGER_HELP);
  // The page's own label constants: a renamed label fails here.
  for (const r of Object.values(CANCEL_REASONS)) expect(ots, r.label).toContain(`“${r.label}”`);
  for (const words of Object.values(EXCEPTION_WORDS)) expect(ol, words).toContain(`“${words}”`);
  for (const label of ['“Cancelled order”', '“Record the cancellation”', '“Keep the order”', '“Why was this order cancelled?”', '“Try again”', '“OK”']) { expect(ots, label).toContain(label); expect(wh, label).toContain(label); }
  for (const label of ['“Start recording from now…”', '“Yes, start now”', '“Cancel”', '“Look up”', '“This pair left: mark it shipped”', '“Close with this note”', '“I have read this”',
    '“↻ Try again”', '“Orders that need a person”', '“Notes from Scan Out”', '“Left with no order”', '“Orders to ship”', '“Pairs that could not be matched”', '“Cancelled order”'])
    expect(ol, label).toContain(label);
  // The two sections' own labels (src/lib/ledgerShopifyDiff.js, src/lib/ledgerGoat.js).
  for (const words of Object.values(DIFF_FILTER_WORDS)) expect(ol, words).toContain(`“${words}”`);
  for (const v of NEEDS_PERSON) expect(ol, v).toContain(`“${VERDICT_LABEL[v]}”`);
  expect(ol).toContain(`“${VERDICT_LABEL.goat_only}”`);
  for (const label of ['“Our count against Shopify’s”', '“Read Shopify again”', '“Search”', '“Clear the search”', '“Download this list as a CSV”', '“Load the list again”', '“Open this listing on Shopify”',
    '“GOAT orders that Shopify does not have”', '“GOAT orders for a person to look at”', '“GOAT orders that are fine”', '“Check now”', '“Checking…”', '“I have looked at this order”',
    '“Show these orders”', '“Hide these orders”', '“What we found”', '“Our pairs of this shoe and size”']) expect(ol, label).toContain(label);
  // The numbers the texts state are the code's.
  expect(ORDER_LEDGER_HELP.goat_needs.tip).toContain(`for ${RECHECK_DAYS} days`);
  expect(ol).toContain(`of the last ${LOOKBACK_DAYS} days`);
  // The warehouse cannot open Order Ledger: its texts never name that page's buttons or cards.
  for (const word of ['Start recording', 'Orders that need a person', 'ORDER_LEDGER', 'Yes, start now']) expect(wh, word).not.toContain(word);
  expect(ots).toContain('“Start recording from now…”');
  // Owner's decisions: the button only releases the order; the worked example.
  for (const help of [ORDERS_TO_SHIP_HELP_ADMIN, ORDERS_TO_SHIP_HELP_WAREHOUSE]) expect(help.cancelling.why).toContain('It does not change the status of any pair.');
  expect(ORDER_LEDGER_HELP.ready.tip).toContain('With 5 pairs On hand and 2 Committed, Available is 3. After those 2 pairs are scanned out, On hand is 3, Committed is 0 and Available is still 3.');
  // Nothing is promised for ever.
  for (const text of [ots, wh, ol]) expect(text).not.toMatch(/\balways\b/i);
});

// ── Browser ──
const hours = (n) => new Date(Date.now() + n * 3600_000).toISOString();
const ORDER = (n, more = {}) => ({ id: String(990000 + n), name: `#E2E${n}`, platform: 'kc', platform_order_no: `KC-GUIDE-${n}`, ordered_at: hours(-30), ship_by: hours(72), trackings: [], carrier: null,
  units: [{ id: n, title: `E2E Guide Shoe ${n}`, size: '9', style: `E2EGUIDE${n}`, state: 'open' }], ...more });
const START = '2026-12-29T15:00:00.000Z';

test.describe('Orders to Ship', () => {
  test('dormant: before the start the page says so, per reader, and nothing of the list is shown', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'warehouse');
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: false, start: null, orders: [] })));
    await page.goto('/orders-to-ship');
    const fab = page.getByTestId('page-guide');
    await expect(page.getByTestId('ots-not-started')).toBeVisible();
    await expect(fab).toHaveAttribute('data-help', 'not_started');
    await expect(page.getByTestId('ots-list')).toHaveCount(0);
    await fab.click();
    const tour = page.getByTestId('page-guide-tour');
    await expect(tour).toContainText('Orders are not recorded yet.');
    // "Every situation" holds the warehouse's words only.
    await page.getByTestId('page-guide-all').click();
    const sheet = page.getByRole('dialog', { name: 'Every situation' });
    await sheet.getByRole('button', { name: /Orders are not recorded yet\./ }).click();
    await expect(sheet).toContainText('There is nothing to press on this page until an admin has started the recording.');
    await expect(sheet).not.toContainText('Start recording');
  });

  test('dormant, admin: the same state names the button on Order Ledger', async ({ page }) => {
    test.slow();
    await loginAs(page, 'admin');
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: false, start: null, orders: [] })));
    await page.goto('/orders-to-ship');
    const fab = page.getByTestId('page-guide');
    await expect(fab).toHaveAttribute('data-help', 'not_started');
    await fab.click();
    await page.getByTestId('page-guide-all').click();
    const sheet = page.getByRole('dialog', { name: 'Every situation' });
    await sheet.getByRole('button', { name: /Orders are not recorded yet\./ }).click();
    await expect(sheet).toContainText('“Start recording from now…”');
  });

  test('started: a failed load can be tried again; the "?" follows late, search, the cancel box, a failed cancel and a recorded one', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'warehouse');
    let answer = json({ ok: false, error: 'The orders to ship could not be read. Try again; if it fails again, tell a lead.' }, 500);
    let orders = [ORDER(1, { ship_by: hours(-3) }), ORDER(2, { ship_by: hours(5) }), ORDER(3)];
    let cancel = json({ ok: false, error: 'KicksCrew order KC-GUIDE-1 has no pair waiting to ship any more. It was already shipped or cancelled. Reload the list.' }, 409);
    const posts = [];
    await page.route('**/api/orders-to-ship*', (route) => {
      if (route.request().method() === 'POST') { posts.push(route.request().postDataJSON()); return route.fulfill(cancel); }
      return route.fulfill(answer);
    });
    await page.goto('/orders-to-ship');
    const fab = page.getByTestId('page-guide');
    // A failed first load is said in words, with a way to read again.
    await expect(page.getByTestId('ots-load-error')).toContainText('could not be read');
    await expect(page.getByTestId('ots-loading')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'load_error');
    answer = json({ ok: true, on: true, start: START, orders });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('ots-row')).toHaveCount(3);
    await expect(fab).toHaveAttribute('data-help', 'late');
    await fab.click();
    await expect(page.getByTestId('page-guide-tour')).toContainText('At least one order is past its ship-by time.');
    await expect(page.getByTestId('page-guide-spot')).toBeVisible();
    await page.getByTestId('page-guide-close').click();

    // Search: the key is about what is shown.
    const search = page.getByLabel('Search the orders to ship');
    await search.fill('KC-GUIDE-2');
    await expect(fab).toHaveAttribute('data-help', 'soon');
    await search.fill('KC-GUIDE-3');
    await expect(fab).toHaveAttribute('data-help', 'ready');
    await search.fill('nothing-like-this');
    await expect(fab).toHaveAttribute('data-help', 'no_match');
    await search.fill('');

    // The cancel box. A cancellation the server refuses stays said, and a good read of the list does not wipe it.
    const row = page.getByTestId('ots-row').filter({ hasText: 'KC-GUIDE-1' });
    await row.getByRole('button', { name: 'Cancelled order' }).click();
    await expect(fab).toHaveAttribute('data-help', 'cancelling');
    await row.getByLabel('The buyer or the platform cancelled it.').check();
    orders = orders.slice(1);
    answer = json({ ok: true, on: true, start: START, orders });
    await row.getByRole('button', { name: 'Record the cancellation' }).click();
    await expect(page.getByTestId('ots-save-error')).toContainText('has no pair waiting to ship any more');
    await expect(page.getByTestId('ots-row')).toHaveCount(2);           // the list was read again
    await expect(page.getByTestId('ots-save-error')).toBeVisible();     // and the reason is still there
    await expect(fab).toHaveAttribute('data-help', 'cancel_failed');
    await page.getByTestId('ots-save-error').getByRole('button', { name: 'OK' }).click();
    await expect(fab).toHaveAttribute('data-help', 'soon');

    // A recorded cancellation: the server's sentence is shown until OK.
    cancel = json({ ok: true, released: 1, afterScan: 0, message: 'KicksCrew order KC-GUIDE-2 is recorded as cancelled. Its pair is no longer reserved. No pair was changed. Report the defective pair on Inbound Issues, so that it is held and not sold again.' });
    const row2 = page.getByTestId('ots-row').filter({ hasText: 'KC-GUIDE-2' });
    await row2.getByRole('button', { name: 'Cancelled order' }).click();
    await row2.getByLabel('The pair is defective.').check();
    orders = orders.slice(1);
    answer = json({ ok: true, on: true, start: START, orders });
    await row2.getByRole('button', { name: 'Record the cancellation' }).click();
    await expect(page.getByTestId('ots-done')).toContainText('Report the defective pair on Inbound Issues');
    await expect(fab).toHaveAttribute('data-help', 'done');
    expect(posts).toEqual([{ cancel: '990001', reason: 'buyer' }, { cancel: '990002', reason: 'defective' }]);
    await page.getByTestId('ots-done').getByRole('button', { name: 'OK' }).click();
    await expect(fab).toHaveAttribute('data-help', 'ready');
  });

  test('started: an empty list, and a server where scans are not tied to orders', async ({ page }) => {
    test.slow();
    await loginAs(page, 'warehouse');
    let answer = json({ ok: true, on: true, start: START, orders: [] });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(answer));
    await page.goto('/orders-to-ship');
    const fab = page.getByTestId('page-guide');
    await expect(page.getByTestId('ots-count')).toContainText('No order is waiting for a pair.');
    await expect(fab).toHaveAttribute('data-help', 'empty');
    answer = json({ ok: true, on: false, start: START, orders: [ORDER(4)] });
    await page.reload();
    await expect(page.getByTestId('ots-off')).toContainText('does not tie pairs to orders on this server now');
    await expect(fab).toHaveAttribute('data-help', 'off');
  });
});

const SUMMARY = (more = {}) => ({ ok: true, enabled: true, matching: true, start: START, sync: { lastAt: START, complete: true, lastError: null },
  queue: { depth: 0, oldest: null, failing: 0, lastError: null }, orders: [{ platform: 'kc', n: 2 }], units: [{ platform: 'kc', state: 'open', n: 2 }], unmatched: [], owed: 0,
  reads: { never: 0, open: 0, last_at: null }, ...more });
const DESK = (more = {}) => ({ ok: true, exceptions: [], noOrder: [], notes: [], platform: { enabled: false, lastPass: null, stockxReads: 0, stockxCap: 6000 }, ...more });
const EXC = { id: 7701, exception_reason: 'platform_unreadable', exception_note: null, state_at: START, title: 'E2E Guide Shoe', variant_title: '9', style_key: 'E2EGUIDE1', size_key: '9',
  name: '#E2E9', platform: 'stockx', platform_order_no: 'SX-GUIDE-9', ordered_at: START, ship_by: null, platform_status: null, vin: null, scanned_at: null };

// One handler for the three reads of the page, by what the URL asks.
const TOTALS = (more = {}) => ({ compared: 10, differ: 0, more: { sizes: 0, pairs: 0 }, less: { sizes: 0, pairs: 0 }, not_on_shopify: { sizes: 0, pairs: 0 }, only_shopify: { sizes: 0, pairs: 0 }, ...more });
const DIFF = (more = {}) => ({ ok: true, start: START, filter: 'all', q: '', totals: TOTALS(), skipped: { noStyle: 0, noStylePairs: 0, noSize: 0, noSizePairs: 0, ourNoSize: 0 },
  shopify: { readAt: new Date(Date.now() - 5 * 60_000).toISOString(), watching: true, running: false, failed: null, truncated: false }, adminStore: '', canRefresh: true, count: 0, pairs: 0, rows: [], limit: 300, ms: 1, ...more });
const DROW = (n, more = {}) => ({ id: `E2EGUIDE${n}|9`, sku: `E2E-GUIDE-${n}`, name: `E2E Guide Shoe ${n}`, keys: [`E2EGUIDE${n}`], size: '9', on_hand: 1, committed: 0, available: 1, oversold: 0, shopify: 3, diff: 2, kind: 'more', held: [],
  listing: 'active', status: 'ACTIVE', inactive_qty: 0, negative: false, product: '', reason: 'Shopify can sell 2 pairs more than we have available. Count this size on the shelf. If our count is right, lower the quantity on Shopify.', ...more });
const GOAT = (more = {}) => ({ ok: true, enabled: false, allowed: true, state: { lastAt: START, read: 12, checked: 3, left: 0, lastError: null }, running: false, needs: [], pending: [], fine: [], counts: [], ...more });
const GROW = { alias_order_id: '880001', channel: 'goat', sold_at: START, name: 'E2E Guide Shoe', sku: 'E2E-GUIDE-1', size: '9', verdict: 'no_mark', pairs: [{ vin: 'SBM-E2E-GUIDE-1', status: 'in_stock', goat_only: false }] };

async function ledgerRoutes(page, get) {
  // The two sections of the page have their own endpoints. Shopify and Alias are never reached.
  await page.route('**/api/shopify-listings/variants*', (route) => route.fulfill(get.shopifyRead ? get.shopifyRead() : json({ ok: true })));
  await page.route('**/api/order-ledger*', (route) => {
    const url = new URL(route.request().url());
    const post = route.request().method() === 'POST';
    if (url.pathname.endsWith('/order-ledger-diff')) return route.fulfill(get.diff ? get.diff(url.searchParams) : json(DIFF()));
    if (url.pathname.endsWith('/order-ledger-goat')) return route.fulfill(post ? (get.goatPost ? get.goatPost(route.request().postDataJSON()) : json({ ok: true })) : (get.goat ? get.goat() : json(GOAT())));
    if (route.request().method() === 'POST') return route.fulfill(get.post ? get.post(route.request().postDataJSON()) : json({ ok: true }));
    if (url.searchParams.get('view') === 'desk') return route.fulfill(get.desk());
    if (url.searchParams.get('sku')) return route.fulfill(get.sku(url.searchParams.get('sku')));
    return route.fulfill(get.summary());
  });
}

test.describe('Order Ledger', () => {
  test('dormant: not started has its own text; confirming is its own; nothing false is said about the lists', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'admin');
    let summary = json(SUMMARY({ start: null, sync: null, orders: [], units: [] }));
    const posts = [];
    await ledgerRoutes(page, { summary: () => summary, desk: () => json(DESK()), diff: () => json(DIFF({ start: null })), sku: (sku) => json({ ok: true, sku, start: null, sizes: [], holds: [] }),
      post: (body) => { posts.push(body); summary = json(SUMMARY()); return json({ ok: true, start: START }); } });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: false, start: null, orders: [] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    await expect(page.getByTestId('ol-start')).toContainText('Recording has not started.');
    await expect(fab).toHaveAttribute('data-help', 'not_started');
    // It used to say "Every pair scanned out in the last 30 days was tied to an order." with nothing recorded.
    await expect(page.locator('[data-guide="ol-no-order-card"]')).toContainText('No pair is listed here.');
    await expect(page.getByText('was tied to an order')).toHaveCount(0);
    // The two sections are on the page before the start too; the page-level text still wins.
    await expect(page.getByTestId('lsd-dormant')).toContainText('The order ledger has not started');
    await expect(page.getByTestId('goat-check')).toContainText('The last check finished at');
    await fab.click();
    const tour = page.getByTestId('page-guide-tour');
    await expect(tour).toContainText('Recording has not started.');
    await expect(page.getByTestId('page-guide-spot')).toBeVisible();
    await page.getByTestId('page-guide-close').click();

    await page.getByRole('button', { name: 'Start recording from now…' }).click();
    await expect(fab).toHaveAttribute('data-help', 'confirm_start');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(fab).toHaveAttribute('data-help', 'not_started');
    expect(posts).toEqual([]);
    await page.getByRole('button', { name: 'Start recording from now…' }).click();
    await page.getByRole('button', { name: 'Yes, start now' }).click();
    await expect(page.locator('[data-guide="ol-recording"]')).toContainText('Orders are recorded since');
    await expect(page.locator('[data-guide="ol-recording"]')).toContainText('EST');
    await expect(fab).toHaveAttribute('data-help', 'ready');
    expect(posts.length).toBe(1);
    expect(Object.keys(posts[0])).toEqual(['start']);
  });

  test('dormant: a server that does not record says so, and the start set by someone else is shown, not an error', async ({ page }) => {
    test.slow();
    await loginAs(page, 'admin');
    let summary = json(SUMMARY({ enabled: false, start: null, sync: null, orders: [], units: [] }));
    await ledgerRoutes(page, { summary: () => summary, desk: () => json(DESK()), sku: (sku) => json({ ok: true, sku, start: null, sizes: [], holds: [] }),
      post: () => { summary = json(SUMMARY()); return json({ ok: false, error: 'The start is already set. To change it, send replace: true with the new start.' }, 409); } });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: false, start: null, orders: [] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    await expect(page.getByTestId('ol-off')).toContainText('recording is switched off here');
    await expect(page.getByText('production server only')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'off');
    // Recording cannot be started where it is switched off: the button is not offered.
    await expect(page.getByTestId('ol-start-off')).toContainText('it cannot be started here');
    await expect(page.getByRole('button', { name: 'Start recording from now…' })).toHaveCount(0);
    summary = json(SUMMARY({ start: null, sync: null, orders: [], units: [] }));
    await page.reload();
    await expect(fab).toHaveAttribute('data-help', 'not_started');
    await page.getByRole('button', { name: 'Start recording from now…' }).click();
    await expect(fab).toHaveAttribute('data-help', 'confirm_start');
    await page.getByRole('button', { name: 'Yes, start now' }).click();
    await expect(page.locator('[data-guide="ol-recording"]')).toBeVisible();
    await expect(page.getByText('send replace: true')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'ready');
  });

  test('a failed load is not "There are none."; then the look-up, an oversold size, and a line that needs a person', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'admin');
    const down = json({ ok: false, error: 'The order ledger could not be read.' }, 500);
    let summary = down; let desk = down;
    let act = json({ ok: false, error: 'That line does not need a person any more. Reload the list.' }, 409);
    const sizes = { E2EGUIDE1: [{ size: '9', on_hand: 5, committed: 2, available: 3 }], E2EGUIDE2: [{ size: '9', on_hand: 1, committed: 2, available: -1 }], E2EGUIDE3: [] };
    await ledgerRoutes(page, { summary: () => summary, desk: () => desk, post: () => act,
      sku: (sku) => json({ ok: true, sku, start: START, sizes: sizes[sku] || [], holds: [{ id: 1, size_key: '9', state: 'open', platform: 'kc', platform_order_no: 'KC-GUIDE-1', name: '#E2E1', ship_by: null }] }) });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: true, start: START, orders: [] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    await expect(page.getByTestId('ol-load-error')).toContainText('could not be read');
    await expect(fab).toHaveAttribute('data-help', 'load_error');
    // Nothing loaded is never shown as "none".
    await expect(page.locator('[data-guide="ol-unmatched"]')).toContainText('This list was not loaded.');
    await expect(page.locator('[data-guide="ol-no-order-card"]')).toContainText('This list was not loaded.');
    await expect(page.getByText('There are none.')).toHaveCount(0);
    await expect(page.getByTestId('ol-desk-error')).toBeVisible();

    summary = json(SUMMARY()); desk = json(DESK({ exceptions: [EXC] }));
    await page.getByTestId('ol-load-error').getByRole('button', { name: '↻ Try again' }).click();
    await expect(page.locator('[data-guide="ol-recording"]')).toBeVisible();
    await expect(fab).toHaveAttribute('data-help', 'desk_error');
    await page.getByTestId('ol-desk-error').getByRole('button', { name: '↻ Try again' }).click();
    // The red message of the failed read goes when a later read works.
    await expect(page.getByTestId('ol-desk-error')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'exceptions');
    const line = page.getByTestId('ol-exception');
    await expect(line).toContainText('The platform could not find this order');
    // It used to promise that this line "clears by itself when the pair is back in stock": no pair is tied to it.
    await expect(line).not.toContainText('clears by itself');
    await expect(line).toContainText('This line is not counted in Committed.');
    await fab.click();
    await expect(page.getByTestId('page-guide-tour')).toContainText('Some orders need a person.');
    await page.getByTestId('page-guide-close').click();

    // A button that did not go through: said until OK, and a good read does not wipe it.
    await line.getByLabel('Note').fill('Checked on StockX: it never shipped.');
    desk = json(DESK());
    await line.getByRole('button', { name: 'Close with this note' }).click();
    await expect(page.getByTestId('ol-act-error')).toContainText('does not need a person any more');
    await expect(page.getByTestId('ol-exception')).toHaveCount(0);       // the lines were read again
    await expect(fab).toHaveAttribute('data-help', 'act_error');
    await page.getByTestId('ol-act-error').getByRole('button', { name: 'OK' }).click();
    await expect(fab).toHaveAttribute('data-help', 'ready');

    // The look-up: the owner's example, an oversold size, nothing found.
    await page.getByLabel('SKU', { exact: true }).fill('E2EGUIDE1');
    await page.getByRole('button', { name: 'Look up' }).click();
    const row = page.getByTestId('ol-sizes').locator('tbody tr');
    await expect(row).toContainText('show the orders');
    expect(await row.locator('td').nth(1).innerText()).toBe('5');
    expect(await row.locator('td').nth(3).innerText()).toBe('3');
    await expect(fab).toHaveAttribute('data-help', 'lookup');
    await page.getByLabel('SKU', { exact: true }).fill('E2EGUIDE2');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByTestId('ol-sizes')).toContainText('More pairs are ordered than we hold.');
    await expect(fab).toHaveAttribute('data-help', 'oversold');
    await page.getByLabel('SKU', { exact: true }).fill('E2EGUIDE3');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByTestId('ol-lookup-empty')).toBeVisible();
    await expect(fab).toHaveAttribute('data-help', 'lookup_empty');
  });

  test('the "Orders to ship" card: its cancel box is the key while it is open', async ({ page }) => {
    test.slow();
    await loginAs(page, 'admin');
    await ledgerRoutes(page, { summary: () => json(SUMMARY()), desk: () => json(DESK()), sku: (sku) => json({ ok: true, sku, start: START, sizes: [], holds: [] }) });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: true, start: START, orders: [ORDER(5)] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    await expect(fab).toHaveAttribute('data-help', 'ready');
    await page.getByTestId('ots-row').getByRole('button', { name: 'Cancelled order' }).click();
    await expect(fab).toHaveAttribute('data-help', 'cancelling');
    await fab.click();
    await expect(page.getByTestId('page-guide-hl')).toContainText('The question');
    await expect(page.getByTestId('page-guide-tour')).toContainText('You are recording that an order was cancelled.');
    await page.getByTestId('page-guide-next').click();
    await expect(page.getByTestId('page-guide-hl')).toContainText('The cancellation box');
    await page.getByTestId('page-guide-close').click();
    await page.getByRole('button', { name: 'Keep the order' }).click();
    await expect(fab).toHaveAttribute('data-help', 'ready');
  });
});

test.describe('Order Ledger: the two sections', () => {
  test('“Our count against Shopify’s”: a failed read, differences, a narrowed list, nothing found, a read that fails, a reading in progress', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'admin');
    const rows = [DROW(1), DROW(2, { kind: 'less', shopify: 0, diff: -1 })];
    const full = { totals: TOTALS({ differ: 2, more: { sizes: 1, pairs: 2 }, less: { sizes: 1, pairs: 1 } }), count: 2, pairs: 3, rows };
    let diff = () => json({ ok: false, error: 'Our count and Shopify’s could not be compared.' }, 500);
    let shopifyRead = json({ ok: false, error: 'Shopify is busy.' }, 503);
    await ledgerRoutes(page, { summary: () => json(SUMMARY()), desk: () => json(DESK()), sku: (sku) => json({ ok: true, sku, start: START, sizes: [], holds: [] }),
      diff: (sp) => diff(sp), shopifyRead: () => shopifyRead });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: true, start: START, orders: [] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    const card = page.getByTestId('ledger-shopify-diff');
    // A failed read is said, with a way to read again; it is never an empty list.
    await expect(page.getByTestId('lsd-error')).toContainText('could not be compared');
    await expect(page.getByTestId('lsd-loading')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'diff_error');
    diff = (sp) => {
      const q = sp.get('q'); const f = sp.get('filter');
      const kept = rows.filter((r) => (!q || r.sku.includes(q)) && (f === 'all' || !f || r.kind === f));
      return json(DIFF({ ...full, filter: f, q, count: kept.length, pairs: kept.length, rows: kept }));
    };
    await page.getByTestId('lsd-error').getByRole('button', { name: '↻ Try again' }).click();
    await expect(page.getByTestId('lsd-row')).toHaveCount(2);
    await expect(page.getByTestId('lsd-error')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'diff_differs');
    await fab.click();
    await expect(page.getByTestId('page-guide-tour')).toContainText('Our count and Shopify’s differ for some sizes.');
    await expect(page.getByTestId('page-guide-hl')).toContainText('The totals');
    await page.getByTestId('page-guide-close').click();

    // Narrowed by a filter, then to nothing by a search.
    await page.getByTestId('lsd-filter-more').click();
    await expect(page.getByTestId('lsd-row')).toHaveCount(1);
    await expect(fab).toHaveAttribute('data-help', 'diff_narrowed');
    await card.getByLabel('Search this list by SKU or shoe name').fill('NOTHING-LIKE-THIS');
    await card.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByTestId('lsd-empty')).toBeVisible();
    await expect(fab).toHaveAttribute('data-help', 'diff_no_match');
    await card.getByRole('button', { name: 'Clear the search' }).click();
    await page.getByTestId('lsd-filter-all').click();
    await expect(fab).toHaveAttribute('data-help', 'diff_differs');

    // "Read Shopify again" that fails: it used to be wiped by the load that follows it.
    await card.getByRole('button', { name: 'Read Shopify again' }).click();
    await expect(page.getByTestId('lsd-act-error')).toContainText('Shopify was not read again. Shopify is busy.');
    await expect(card.getByRole('button', { name: 'Read Shopify again' })).toBeEnabled();   // the load that follows the failed read is over
    await expect(page.getByTestId('lsd-row')).toHaveCount(2);
    await expect(page.getByTestId('lsd-act-error')).toBeVisible();      // and the reason is still there
    await expect(fab).toHaveAttribute('data-help', 'diff_act_error');
    await page.getByTestId('lsd-act-error').getByRole('button', { name: 'OK' }).click();
    await expect(fab).toHaveAttribute('data-help', 'diff_differs');

    // A reading in progress, then old figures.
    shopifyRead = json({ ok: true });
    const base = diff;
    diff = () => json(DIFF({ ...full, shopify: { readAt: new Date(Date.now() - 5 * 60_000).toISOString(), watching: true, running: true, failed: null, truncated: false } }));
    await card.getByRole('button', { name: 'Read Shopify again' }).click();
    await expect(fab).toHaveAttribute('data-help', 'diff_reading');
    diff = () => json(DIFF({ ...full, shopify: { readAt: new Date(Date.now() - 5 * 3_600_000).toISOString(), watching: false, running: false, failed: null, truncated: false } }));
    await expect(fab).toHaveAttribute('data-help', 'diff_stale', { timeout: 15_000 });   // the section asks again every 5 s while a reading runs
    await expect(card).toContainText('so the list below can be wrong');
    diff = base;
  });

  test('GOAT orders: a failed read, an order for a person, “I have looked” that is refused keeps its reason, a check that runs', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'admin');
    let goat = json({ ok: false, error: 'The GOAT order check could not be read.' }, 500);
    let answer = json({ ok: false, error: 'That order does not need a person any more. Reload the list.' }, 409);
    const posts = [];
    await ledgerRoutes(page, { summary: () => json(SUMMARY()), desk: () => json(DESK()), sku: (sku) => json({ ok: true, sku, start: START, sizes: [], holds: [] }),
      goat: () => goat, goatPost: (body) => { posts.push(body); return answer; } });
    await page.route('**/api/orders-to-ship*', (route) => route.fulfill(json({ ok: true, on: true, start: START, orders: [] })));
    await page.goto('/order-ledger');
    const fab = page.getByTestId('page-guide');
    const card = page.getByTestId('goat-check');
    await expect(page.getByTestId('lgc-error')).toContainText('could not be read');
    await expect(page.getByTestId('lgc-loading')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', 'goat_error');
    goat = json(GOAT({ needs: [GROW], counts: [{ verdict: 'no_mark', reviewed: false, n: 1 }] }));
    await page.getByTestId('lgc-error').getByRole('button', { name: '↻ Try again' }).click();
    const row = page.getByTestId('goat-needs-row');
    await expect(row).toContainText('No pair is marked GOAT-only');
    await expect(fab).toHaveAttribute('data-help', 'goat_needs');
    await fab.click();
    await expect(page.getByTestId('page-guide-tour')).toContainText('Some GOAT orders need a person to look.');
    await expect(page.getByTestId('page-guide-tour')).toContainText('the order comes back onto this list');
    await page.getByTestId('page-guide-close').click();

    // No note, no button. With a note, a refusal stays on the screen after the list is read again.
    await expect(row.getByRole('button', { name: 'I have looked at this order' })).toBeDisabled();
    await row.getByLabel('Note for GOAT order 880001').fill('The pair SBM-E2E-GUIDE-1 was sold on GOAT.');
    await row.getByRole('button', { name: 'I have looked at this order' }).click();
    await expect(page.getByTestId('lgc-act-error')).toContainText('does not need a person any more');
    await expect(row.getByLabel('Note for GOAT order 880001')).toHaveValue('The pair SBM-E2E-GUIDE-1 was sold on GOAT.');   // typed text is kept
    await expect(fab).toHaveAttribute('data-help', 'goat_act_error');
    expect(posts).toEqual([{ action: 'reviewed', id: '880001', note: 'The pair SBM-E2E-GUIDE-1 was sold on GOAT.' }]);
    await page.getByTestId('lgc-act-error').getByRole('button', { name: 'OK' }).click();
    await expect(fab).toHaveAttribute('data-help', 'goat_needs');

    // "Check now": the check runs on the server; then a check that had a problem.
    answer = json({ ok: true, started: true, running: true });
    goat = json(GOAT({ running: true, needs: [GROW] }));
    await card.getByRole('button', { name: 'Check now' }).click();
    await expect(card.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await expect(fab).toHaveAttribute('data-help', 'goat_checking');
    goat = json(GOAT({ state: { lastAt: START, read: 12, checked: 3, left: 0, lastError: 'GOAT did not answer.' } }));
    await expect(fab).toHaveAttribute('data-help', 'goat_problem', { timeout: 15_000 });   // the section asks again every 4 s while a check runs
    await expect(page.getByTestId('lgc-problem')).toContainText('GOAT did not answer.');
  });
});
