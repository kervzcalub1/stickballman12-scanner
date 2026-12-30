// The "?" guide on Scan Out and Inventory, with the order ledger (docs/context/page-guide.md,
// "Scan Out and Inventory with the order ledger"; docs/context/order-ledger.md).
//
// THE ONE SWITCH. The ledger is either not started (each page is what it was before it) or
// started (a scan is tied to its order; Inventory shows On hand / Committed / Available). Each
// page learns it from its own list answer, and gives the guide ONE help object per reader AND per
// state. So:
//   - a reader on a system where the ledger is not started gets exactly the texts from before the
//     ledger (pinned here by a hash of the objects as they were on main), and no ledger text;
//   - once it is started, every key the screen can ask for is in that reader's object.
// The browser tests answer every list call themselves (page.route): no test here reads the
// database's ledger, Shopify or a marketplace.
import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loginAs } from './helpers/auth.js';
import { PH_PATHS } from '../src/lib/ph.js';
import { SCAN_OUT_HELP, SCAN_OUT_LEDGER_HELP, scanOutHelpFor, scanOutHelpKey, scanOutTourFor } from '../src/lib/help/scanOut.js';
import { INVENTORY_HELP, INVENTORY_LEDGER_HELP, inventoryHelpFor, inventoryFallback, inventoryHelpKey, inventoryTourFor } from '../src/lib/help/inventory.js';
import { PLATFORM_LABEL, LABEL_PLATFORMS, oversoldWords, heldWords } from '../src/lib/orderLedger.js';

const src = (f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const sentence = (t) => /[.?!”]$/.test(t);
const B = [false, true];
function* grid(spec) {
  const names = Object.keys(spec);
  const total = names.reduce((n, k) => n * spec[k].length, 1);
  for (let i = 0; i < total; i++) {
    let r = i; const s = {};
    for (const k of names) { s[k] = spec[k][r % spec[k].length]; r = Math.floor(r / spec[k].length); }
    yield s;
  }
}
const hash = (help, tour) => crypto.createHash('sha256').update(JSON.stringify([help, Object.keys(help).map((k) => tour(k))])).digest('hex').slice(0, 16);
const keysOf = (states, keyOf) => new Set(states.map(keyOf));
// Texts, tones and tours of one object: complete sentences, every tour step names a part.
function checkObject(name, help, tour) {
  for (const [k, h] of Object.entries(help)) {
    expect(['ok', 'warn', 'stop'], `${name} ${k}`).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, `${name} ${k}`).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${name} ${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(new Set(steps.map((x) => x.sel)).size, `${name} ${k}: no part twice`).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${name} ${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${name} ${k} tour: ${t}`).toBeTruthy();
    }
  }
  expect(new Set(Object.values(help).map((h) => h.title)).size, `${name}: no two situations share a title`).toBe(Object.keys(help).length);
}
const all = (help, tour) => JSON.stringify(help) + JSON.stringify(Object.keys(help).flatMap((k) => tour(k)));

// ---------------------------------------------------------------------------------------------
// Scan Out
// ---------------------------------------------------------------------------------------------
const SO_LEDGER_KEYS = ['pick_label', 'pick_order', 'label_held'];
const soStates = (admin, ledger) => [...grid({ camera: B, error: B, hasToday: B, loadError: B, fails: [0, 2], rows: [0, 3], canUndoLast: B, everyone: admin ? B : [false],
  // A label card or a question exists only where the ledger answers; the grid still offers them to
  // the state where it is not started, to prove the key function never returns a ledger key there.
  pick: [null, 'label', 'order'], label: B })].map((s) => ({ ...s, ledger }));

test('Scan Out, ledger NOT started: every reader gets exactly the texts from before the ledger, and no ledger key', () => {
  // The objects as they were on main before this change (help + every tour), by reader.
  expect(hash(scanOutHelpFor(true), scanOutTourFor(true))).toBe('8e35eb477098946b');
  expect(hash(scanOutHelpFor(false), scanOutTourFor(false))).toBe('db4a7470f62a7153');
  for (const admin of B) {
    // Not started, and not known yet (the list has not answered), are the same reader.
    for (const ledger of [false, undefined, null]) {
      expect(scanOutHelpFor(admin, ledger)).toBe(scanOutHelpFor(admin));
      expect(scanOutTourFor(admin, ledger)).toBe(scanOutTourFor(admin));
      const help = scanOutHelpFor(admin, ledger);
      const seen = keysOf(soStates(admin, ledger), scanOutHelpKey);
      for (const k of seen) expect(help[k], `${admin ? 'admin' : 'warehouse'}: "${k}"`).toBeTruthy();
      for (const k of SO_LEDGER_KEYS) { expect(seen.has(k), k).toBe(false); expect(help[k], k).toBeUndefined(); }
      for (const [k, h] of Object.entries(help)) if (k !== 'everyone' || admin) expect(h).toBe(SCAN_OUT_HELP[k]);
      // None of the started page's words.
      expect(all(help, scanOutTourFor(admin, ledger))).not.toMatch(/shipping label|Choose the order|no order found|pre-sell pair|Order Ledger|Committed/);
    }
  }
});

test('Scan Out, ledger started: every key the screen can ask for is in the reader’s object, in priority order', () => {
  for (const admin of B) {
    const name = `Scan Out started / ${admin ? 'admin' : 'warehouse'}`;
    const help = scanOutHelpFor(admin, true); const tour = scanOutTourFor(admin, true);
    const seen = keysOf(soStates(admin, true), scanOutHelpKey);
    for (const k of seen) expect(help[k], `${name}: "${k}"`).toBeTruthy();
    expect(Object.keys(help).sort()).toEqual([...seen].sort());
    for (const k of SO_LEDGER_KEYS) expect(seen.has(k), k).toBe(true);
    checkObject(name, help, tour);
    // One source: a reader's entry is the started master's, except the one worded for the floor.
    for (const [k, h] of Object.entries(help)) if (admin || k !== 'ready') expect(h, k).toBe(SCAN_OUT_LEDGER_HELP[k]);
    // What is false once a scan is tied to its order is gone.
    expect(all(help, tour)).not.toContain('It does not match an order to a pair.');
    expect(all(help, tour)).not.toContain('No order is matched');
    expect(help.ready).not.toBe(SCAN_OUT_HELP.ready);
    expect(help.empty).not.toBe(SCAN_OUT_HELP.empty);
  }
  // Only an admin has “Everyone” and the Order Ledger page.
  const floor = all(scanOutHelpFor(false, true), scanOutTourFor(false, true));
  expect(floor).not.toMatch(/“Everyone”|“Only mine”|Order Ledger|Left with no order/);
  expect(scanOutHelpFor(false, true).everyone).toBeUndefined();
  expect(all(scanOutHelpFor(true, true), scanOutTourFor(true, true))).toContain('“Left with no order”');
  expect(src('src/screens/OrderLedger.jsx')).toContain('<h3>Left with no order</h3>');

  // Priority: the camera, then the question that is open (nothing is saved until it is answered),
  // then the label that waits for its pair, then the failed take-back, then the rest as before.
  const s = { ledger: true, hasToday: true, rows: 3, canUndoLast: true };
  expect(scanOutHelpKey(s)).toBe('ready');
  expect(scanOutHelpKey({ ...s, camera: true, pick: 'order', label: true })).toBe('camera');
  expect(scanOutHelpKey({ ...s, pick: 'label', label: true, error: true, fails: 2 })).toBe('pick_label');
  expect(scanOutHelpKey({ ...s, pick: 'order', error: true, fails: 2 })).toBe('pick_order');
  expect(scanOutHelpKey({ ...s, label: true, error: true, fails: 2 })).toBe('label_held');
  expect(scanOutHelpKey({ ...s, error: true, fails: 2 })).toBe('error');
  expect(scanOutHelpKey({ ...s, fails: 2 })).toBe('not_saved');
  expect(scanOutHelpKey({ ...s, rows: 0, canUndoLast: false })).toBe('empty');
  // A label read before today's list answered (the ledger is known from the label's own answer).
  expect(scanOutHelpKey({ ledger: true, label: true, loadError: true })).toBe('label_held');
  expect(scanOutHelpKey({ ledger: true, loadError: true })).toBe('load_error');
  // The same state where the ledger is not started is never a ledger key.
  expect(scanOutHelpKey({ ...s, ledger: false, pick: 'order', label: true })).toBe('ready');
  // The tour starts at the card the situation is about.
  expect(scanOutTourFor(false, true)('pick_label')[0].sel).toBe('[data-testid="so-pick"]');
  expect(scanOutTourFor(false, true)('pick_order')[0].sel).toBe('[data-testid="so-pick"]');
  expect(scanOutTourFor(false, true)('label_held')[0].sel).toBe('[data-testid="so-label"]');
});

test('Scan Out, ledger started: the guide quotes the screen’s own labels and the platforms that need a label', () => {
  const screen = src('src/screens/ScanOut.jsx');
  const text = all(scanOutHelpFor(true, true), scanOutTourFor(true, true));
  for (const label of ['Scan out for this order', 'Not now', 'Clear the label', 'Choose the order…']) {
    expect(screen.includes(`>${label}<`), `the screen still shows ${label}`).toBeTruthy();
    expect(text, label).toContain(`“${label}”`);
  }
  for (const words of ['no order found', 'pre-sell pair', 'taken back']) { expect(screen).toContain(words); expect(text).toContain(`“${words}”`); }
  // The platforms whose pairs are never tied without the label, as the screen names them.
  expect(LABEL_PLATFORMS).toEqual(['alias', 'stockx', 'sg']);
  for (const p of LABEL_PLATFORMS) expect(text, p).toContain(PLATFORM_LABEL[p]);
  // The screen itself no longer says that EVERY scanned pair is tied to an order.
  expect(screen).not.toContain('Each pair you scan is tied to its order.');
  // The mount passes the state the page learned, to all three pure pieces.
  expect(screen).toContain('help={scanOutHelpFor(admin, ledger)} tour={scanOutTourFor(admin, ledger)}');
  expect(screen).toContain("scanOutHelpKey({ ledger, pick: pick ? (pick.scanLabel ? 'label' : 'order') : null, label: !!label,");
});

// ---------------------------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------------------------
const INV_LEDGER_KEYS = ['numbers_error', 'orders_empty', 'orders_committed', 'orders_oversold', 'detail_left_for'];
const sticker = [null, { loading: true }, { error: true }, { state: 'assigned', item: true }, { state: 'assigned' }, { state: 'available' }, { state: 'void' }, { state: 'unknown' }, { state: 'other' }];
const invBase = { mode: ['list', 'detail'], error: B, hasData: B, count: [0, 5], capped: B, rapid: B, camera: B, ticked: [0, 2], openLines: [0, 1], sticker: [null, { loading: true }, { state: 'available' }],
  hasDetail: B, status: ['in_stock', 'shipped'], ledgerFilter: ['', 'committed', 'oversold'], stockError: B, leftFor: B };
const invStates = (canEdit, ledger) => [
  ...[...grid(canEdit ? { ...invBase, staged: B, stagedDetail: B } : invBase)],
  ...sticker.map((st) => ({ mode: 'detail', sticker: st })),
].map((s) => ({ ...s, canEdit, ledger }));

test('Inventory, ledger NOT started: every reader gets exactly the texts from before the ledger, and no ledger key', () => {
  expect(hash(inventoryHelpFor(true), inventoryTourFor(true))).toBe('eaac1c26cb50c9b6');
  expect(hash(inventoryHelpFor(false), inventoryTourFor(false))).toBe('a5502d320e3915b6');
  for (const canEdit of B) {
    for (const ledger of [false, undefined, null]) {
      expect(inventoryHelpFor(canEdit, ledger)).toBe(inventoryHelpFor(canEdit));
      expect(inventoryTourFor(canEdit, ledger)).toBe(inventoryTourFor(canEdit));
      const help = inventoryHelpFor(canEdit, ledger);
      const seen = keysOf(invStates(canEdit, ledger), inventoryHelpKey);
      for (const k of seen) expect(help[k], `${canEdit ? 'edit' : 'view'}: "${k}"`).toBeTruthy();
      expect(help[inventoryFallback(canEdit)]).toBeTruthy();
      for (const k of INV_LEDGER_KEYS) { expect(seen.has(k), k).toBe(false); expect(help[k], k).toBeUndefined(); }
      expect(all(help, inventoryTourFor(canEdit, ledger))).not.toMatch(/On hand|Committed|Oversold|“Orders”|Order Ledger|Orders to Ship|scanned out for an order/);
    }
  }
});

test('Inventory, ledger started: every key the screen can ask for is in the reader’s object, in priority order', () => {
  for (const canEdit of B) {
    const name = `Inventory started / ${canEdit ? 'edit' : 'view'}`;
    const help = inventoryHelpFor(canEdit, true); const tour = inventoryTourFor(canEdit, true);
    const seen = keysOf(invStates(canEdit, true), inventoryHelpKey);
    for (const k of seen) expect(help[k], `${name}: "${k}"`).toBeTruthy();
    expect(Object.keys(help).sort()).toEqual([...seen].sort());
    for (const k of INV_LEDGER_KEYS) expect(seen.has(k), k).toBe(true);
    expect(help[inventoryFallback(canEdit)]).toBeTruthy();
    checkObject(name, help, tour);
    // Everything the ledger does not touch is still the one text from before it.
    for (const k of ['loading', 'error', 'rapid', 'camera', 'empty', 'detail_loading', 'detail_missing', 'sticker_free']) expect(help[k], k).toBe(INVENTORY_HELP[k]);
    // The ordinary text of each reader names the four numbers, says what “Unavailable” counts, and sends the reader into a line for the sizes.
    const plain = help[inventoryFallback(canEdit)].steps.join(' ');
    expect(plain).toContain('“Unavailable”, “Committed”, “Available” and “On hand”');
    expect(plain).toContain('“Unavailable” counts the pairs of the shoe that we still hold but that are not counted as On hand.');
    expect(plain).toContain('open a line with the status In Stock');
    // Nothing about numbers on size chips, three numbers, dates, or the Qty column (not shown while the ledger is on).
    expect(all(help, tour)).not.toMatch(/three numbers|on the size chips|whatever dates and filters|regardless|“Qty”|Qty column|Tell a lead or an admin/);
    // The table of sizes comes after the open line in the tour, and the line's own step says to open it.
    const sels = tour('ready').map((x) => x.sel);
    expect(sels.indexOf('.szq-ledger')).toBeGreaterThan(sels.indexOf('.inv-detail'));
    expect(tour('ready').find((x) => x.hl === 'One line').points.join(' ')).toContain('Open a line with the status In Stock');
  }
  // The PH team's view: still none of the status controls, and no Orders to Ship page (its API refuses PH).
  const view = all(inventoryHelpFor(false, true), inventoryTourFor(false, true));
  expect(view).not.toMatch(/“Edit status”|“Use tag”|Status box|status button|pencil next to SKU|Pending change|press Add|Orders to Ship/);
  expect(view).not.toMatch(/\bSave\b/);
  expect(inventoryHelpFor(false, true).detail_left_for.steps.join(' ')).not.toContain('Returned');
  expect(all(inventoryHelpFor(true, true), inventoryTourFor(true, true))).toContain('Orders to Ship');
  expect(src('api/orders-to-ship.js')).toMatch(/requireRole\(req, res, \['warehouse'\]\)/);
  expect(src('api/items/stock.js')).toContain("requireRole(req, res, ['warehouse', 'ph_team'])");

  const s = { mode: 'list', ledger: true, canEdit: true, hasData: true, count: 5 };
  expect(inventoryHelpKey(s)).toBe('ready');
  expect(inventoryHelpKey({ ...s, canEdit: false })).toBe('view_only');
  // What the person is doing still wins; then the failed read; then the reason the list is empty.
  expect(inventoryHelpKey({ ...s, staged: true, stockError: true, ledgerFilter: 'oversold' })).toBe('staged');
  expect(inventoryHelpKey({ ...s, ticked: 2, stockError: true })).toBe('selection');
  expect(inventoryHelpKey({ ...s, error: true, stockError: true })).toBe('error');
  expect(inventoryHelpKey({ ...s, stockError: true, capped: true, ledgerFilter: 'committed' })).toBe('numbers_error');
  expect(inventoryHelpKey({ ...s, count: 0, ledgerFilter: 'committed', stockError: true })).toBe('orders_empty');
  expect(inventoryHelpKey({ ...s, count: 0 })).toBe('empty');
  expect(inventoryHelpKey({ ...s, capped: true, ledgerFilter: 'oversold' })).toBe('capped');
  expect(inventoryHelpKey({ ...s, ledgerFilter: 'oversold', openLines: 1 })).toBe('orders_oversold');
  expect(inventoryHelpKey({ ...s, ledgerFilter: 'committed', canEdit: false })).toBe('orders_committed');
  expect(inventoryHelpKey({ ...s, openLines: 1 })).toBe('open_line');
  // One pair: only a Shipped pair whose scan named an order.
  const d = { mode: 'detail', ledger: true, canEdit: true, hasDetail: true };
  expect(inventoryHelpKey({ ...d, status: 'shipped', leftFor: true })).toBe('detail_left_for');
  expect(inventoryHelpKey({ ...d, status: 'shipped' })).toBe('detail_closed');
  expect(inventoryHelpKey({ ...d, status: 'in_stock', leftFor: true })).toBe('detail');
  // Where the ledger is not started the same states are the old keys.
  expect(inventoryHelpKey({ ...s, ledger: false, ledgerFilter: 'oversold', stockError: true })).toBe('ready');
  expect(inventoryHelpKey({ ...d, ledger: false, status: 'shipped', leftFor: true })).toBe('detail_closed');
  // The tours start at the part the situation is about.
  expect(inventoryTourFor(true, true)('numbers_error')[0].sel).toBe('[data-testid="inv-ledger-error"]');
  expect(inventoryTourFor(true, true)('orders_oversold')[0].sel).toBe('[data-guide="inv-orders-filter"]');
  expect(inventoryTourFor(true, true)('detail_left_for')[0].sel).toBe('[data-testid="item-left-for"]');
  expect(inventoryTourFor(false, true)('ready').map((x) => x.sel)).toEqual(expect.arrayContaining(['[data-testid="inv-led"]', '.szq-ledger', '[data-guide="inv-orders-filter"]', '[data-testid="inv-ledger-notlisted"]']));
});

test('Inventory, ledger started: the guide quotes the screen’s labels, and the owner’s example', () => {
  const screen = src('src/screens/Inventory.jsx'); const parts = src('src/components/InventoryLedger.jsx');
  const text = all(INVENTORY_LEDGER_HELP, inventoryTourFor(true, true));
  for (const label of ['Unavailable', 'Committed', 'Available', 'On hand']) { expect(parts).toContain(`<span className="inv-led-label">${label}</span>{' '}<b`); expect(text).toContain(`“${label}”`); }
  for (const label of ['Has committed pairs', 'Oversold', 'All']) { expect(screen).toContain(`>${label}</option>`); expect(text).toContain(`“${label}”`); }
  expect(screen).toContain('<label data-guide="inv-orders-filter">Orders'); expect(text).toContain('“Orders”');
  expect(screen).toContain('↻ Try again</button>'); expect(text).toContain('“↻ Try again”');
  expect(screen).toContain('<dt>Order</dt><dd data-testid="item-left-for">'); expect(text).toContain('The row “Order”');
  // The red and the grey line, in the words the screen makes them from.
  expect(oversoldWords(2, '9')).toMatch(/^Oversold by 2 in size 9/); expect(text).toContain('“Oversold by”');
  expect(heldWords([{ why: 'no_box', n: 1 }])).toContain('not counted as On hand'); expect(text).toContain('that are not counted as On hand. When it is above 0, the line under the numbers says why.');
  // Owner, 2026-12-29: 5 on hand with 2 committed shows Available 3; after the 2 are scanned out: 3 / 0 / 3.
  expect(text).toContain('A shoe with 5 pairs on hand and 2 committed shows Available 3. After those 2 pairs are scanned out for their orders on Scan Out, the shoe shows On hand 3, Committed 0 and Available 3.');
  // The mount passes the state the list answered, to all three pure pieces.
  expect(screen).toContain('help={inventoryHelpFor(canEditStock, ledgerOn)} tour={inventoryTourFor(canEditStock, ledgerOn)}');
  expect(screen).toContain('const ledgerOn = !!data?.ledger?.on;');
});

// ---------------------------------------------------------------------------------------------
// In the browser. Every list call is answered here.
// ---------------------------------------------------------------------------------------------
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const titles = (help) => Object.values(help).map((h) => h.title);
async function everySituation(page, help) {
  await page.getByTestId('page-guide').click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toBeVisible();
  const rows = (await sheet.locator('.rcn-help-row').allTextContents()).map((t) => t.replace(/[+−]$/, ''));
  expect(rows).toEqual(titles(help));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
}
const scanRow = (id, vin, more = {}) => ({ id, item_id: id, vin, sku: 'E2E-GUIDE-100', size: '9', name: 'E2E Guide Shoe', prev_status: 'in_stock', username: 'e2e_wh', user_name: 'E2E Warehouse',
  created_at: new Date().toISOString(), undone_at: null, undone_by: null, fresh: true, ...more });
const todayOf = (mine, ledger) => ({ ok: true, mine, people: mine.length ? [{ who: 'E2E Warehouse', username: 'e2e_wh', pairs: mine.length }] : [], outToday: mine.length, myToday: mine.length,
  shopify: { pairs: 4, orders: 4, read_at: null }, undoMinutes: 30, ...(ledger ? { ledger: true } : {}) });
const scanBox = (page) => page.getByTestId('so-input');
const scan = async (page, code) => { await scanBox(page).fill(code); await scanBox(page).press('Enter'); };

test('Scan Out in the browser, ledger NOT started: the old texts, and a label is not read', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const posts = [];
  await page.route('**/api/scan-out*', (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json(todayOf([scanRow(1, 'SBM-990707-000001')], false)));
    posts.push(route.request().postDataJSON());
    return route.fulfill(json({ ok: false, error: 'This test saves nothing.' }, 500));
  });
  await page.route('**/api/items/scan-failure*', (route) => route.fulfill(json({ ok: true })));
  await page.goto('/scan-out');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await expect(scanBox(page)).toHaveAttribute('placeholder', 'Scan the sticker (SBM-…)');
  await expect(page.getByTestId('so-gap')).toContainText('No order is matched to a pair.');
  await everySituation(page, scanOutHelpFor(false, false));
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Scan the sticker of the pair here.');
  await page.keyboard.press('Escape');
  // A shipping label is not a sticker here: stopped on the screen, nothing is asked of the server.
  await scan(page, '1Z999AA10123456784');
  await expect(page.getByTestId('so-fails')).toContainText('is not a sticker');
  await expect(page.getByTestId('so-label')).toHaveCount(0);
  expect(posts).toEqual([]);
  await expect(fab).toHaveAttribute('data-help', 'not_saved');
});

test('Scan Out in the browser, ledger started: label → pair, the two questions, and a question that is not lost', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const A = 'SBM-990707-000011'; const Bv = 'SBM-990707-000012'; const C = 'SBM-990707-000013'; const L = 'SBM-990707-000014';
  const TRK = '1Z999AA10123456784';
  let mine = [scanRow(1, 'SBM-990707-000001', { order_state: 'matched', order_platform: 'kc', order_no: 'KC-1001' }), scanRow(2, 'SBM-990707-000002', { order_state: 'no_order' }), scanRow(3, 'SBM-990707-000003', { order_state: 'presell' })];
  const order = (platform, no) => ({ platform, platformLabel: PLATFORM_LABEL[platform], order: no });
  const choice = (unit, platform, no) => ({ unit, ...order(platform, no), ordered_at: '2026-12-29T15:00:00Z', ship_by: null, tracked: LABEL_PLATFORMS.includes(platform) });
  const saved = (vin, o) => { mine = [scanRow(mine.length + 1, vin, { order_state: 'matched', order_platform: o.platform, order_no: o.order }), ...mine]; return json({ ok: true, scan: { id: mine.length }, item: { vin, name: 'E2E Guide Shoe', sku: 'E2E-GUIDE-100', size: '9' }, orderState: 'matched', matchedBy: 'label', orderLeft: 0, order: o }); };
  const posts = [];
  await page.route('**/api/scan-out*', (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json(todayOf(mine, true)));
    const b = route.request().postDataJSON(); posts.push(b);
    const item = { vin: b.vin, name: 'E2E Guide Shoe', sku: 'E2E-GUIDE-100', size: '9' };
    if (b.label && b.vin == null) return route.fulfill(json({ ok: true, order: { id: 1, ...order('stockx', 'SX-2002'), ship_by: '2026-12-31T22:00:00Z', pairs: [], words: 'E2E Guide Shoe, size 9' } }));
    if (b.vin === L) return route.fulfill(saved(L, order('stockx', 'SX-2002')));
    if (b.vin === A && !b.unit) return route.fulfill(json({ ok: false, choose: [choice(11, 'alias', 'AL-3003')], scanLabel: true, item, error: 'Scan the shipping label first. E2E Guide Shoe, size 9 is on an order that has a shipping label: GOAT / Alias order AL-3003. If the label cannot be scanned, choose the order from the list.' }, 409));
    if (b.vin === Bv) return route.fulfill(saved(Bv, order('kc', 'KC-4004')));
    if (b.vin === C && !b.unit) return route.fulfill(json({ ok: false, choose: [choice(21, 'kc', 'KC-5005'), choice(22, 'poizon', 'PZ-6006')], scanLabel: false, item, error: '2 orders are waiting for E2E Guide Shoe, size 9. Choose the order this pair is for.' }, 409));
    if (b.vin === C && b.unit === 22) return route.fulfill(saved(C, order('poizon', 'PZ-6006')));
    return route.fulfill(json({ ok: false, error: 'Not expected by this test.' }, 500));
  });
  await page.goto('/scan-out');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await expect(scanBox(page)).toHaveAttribute('placeholder', 'Scan the shipping label, then the sticker (SBM-…)');
  // The line of totals no longer promises that every pair gets an order; the list says which did.
  await expect(page.getByTestId('so-gap')).toContainText('A pair you scan is tied to the order that waits for it');
  await expect(page.getByTestId('so-list')).toContainText('KicksCrew KC-1001');
  await expect(page.getByTestId('so-list')).toContainText('no order found');
  await expect(page.getByTestId('so-list')).toContainText('pre-sell pair');
  // "Every situation" is the started reader's list: no old "ready", no “Everyone”.
  await everySituation(page, scanOutHelpFor(false, true));
  await fab.click();
  const card = page.getByTestId('page-guide-tour');
  await expect(card).toContainText('Scan the label of the parcel here, then the sticker of the pair.');   // the card shows the lit part's title
  await expect(card).not.toContainText('Scan the sticker of the pair here.');
  await page.keyboard.press('Escape');

  // 1. A shipping label: the card names its order, and the "?" is about that card.
  await scan(page, TRK);
  await expect(page.getByTestId('so-label')).toContainText('Label: StockX order SX-2002');
  await expect(fab).toHaveAttribute('data-help', 'label_held');
  await fab.click();
  await expect(card).toContainText('This is the order of the label you scanned.');
  await expect(card).toContainText('The label that was read');
  await page.keyboard.press('Escape');
  await scan(page, L);
  await expect(page.getByTestId('so-label')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  expect(posts.at(-1)).toEqual({ vin: L, label: TRK });

  // 2. A sticker whose order needs its label: nothing is saved, the "?" says to scan the label.
  await scan(page, A);
  await expect(page.getByTestId('so-pick')).toContainText('Scan the shipping label first.');
  await expect(fab).toHaveAttribute('data-help', 'pick_label');
  await fab.click();
  await expect(card).toContainText('The page needs the order of this pair.');
  await expect(card).toContainText('Which order?');
  await page.keyboard.press('Escape');

  // 3. DEFECT FIXED: another pair saved meanwhile does not throw the open question away.
  await scan(page, Bv);
  await expect(page.getByTestId('so-list')).toContainText('KicksCrew KC-4004');
  await expect(page.getByTestId('so-pick')).toContainText(A);
  await expect(fab).toHaveAttribute('data-help', 'pick_label');

  // 4. DEFECT FIXED: a second pair that needs an answer takes the card, and the first pair is
  //    listed as not scanned out (it used to vanish with nothing on the screen).
  await scan(page, C);
  await expect(page.getByTestId('so-pick')).toContainText('Choose the order this pair is for.');
  await expect(page.getByTestId('so-pick')).toContainText(C);
  await expect(page.getByTestId('so-fails')).toContainText(`${A} was not scanned out: no order was chosen for it`);
  await expect(fab).toHaveAttribute('data-help', 'pick_order');   // the open question wins over the card of failed scans
  await fab.click();
  await expect(card).toContainText('Which order?');
  await page.keyboard.press('Escape');
  const ask = page.getByTestId('so-pick');
  await expect(ask.getByRole('button', { name: 'Scan out for this order' })).toBeDisabled();
  await ask.getByLabel('Order for this pair').selectOption('22');
  await ask.getByRole('button', { name: 'Scan out for this order' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId('so-list')).toContainText('POIZON PZ-6006');
  expect(posts.at(-1)).toEqual({ vin: C, unit: 22 });
  await expect(fab).toHaveAttribute('data-help', 'not_saved');
  await fab.click();
  await expect(card).toContainText('These scans did not go through.');
  await page.keyboard.press('Escape');
  await page.getByTestId('so-fails').getByRole('button', { name: 'Clear' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
});

test('Scan Out in the browser, ledger state NOT KNOWN (list not answered, or not read): a non-sticker makes no request', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const posts = []; let answer = 'hold'; const held = [];
  await page.route('**/api/scan-out*', (route) => {
    if (route.request().method() !== 'GET') { posts.push(route.request().postDataJSON()); return route.fulfill(json({ ok: false, error: 'Not expected by this test.' }, 500)); }
    if (answer === 'hold') { held.push(route); return undefined; }
    return route.fulfill(json({ ok: false, error: 'Server is down.' }, 500));
  });
  let logged = 0;
  await page.route('**/api/items/scan-failure*', (route) => { logged += 1; return route.fulfill(json({ ok: true })); });
  const SAME = (code) => `“${code}” is not a sticker. Scan the SBM-… label on the pair, not the box barcode.`;
  // 1. Today's list has not answered yet: refused on the screen, as before the ledger.
  await page.goto('/scan-out');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'loading');
  await scan(page, '1Z999AA10123456784');
  await expect(page.getByTestId('so-fails')).toContainText(SAME('1Z999AA10123456784'));
  await expect(page.getByTestId('so-label')).toHaveCount(0);
  expect(posts).toEqual([]);
  // 2. The list could not be read: the same.
  answer = 'fail'; for (const r of held) await r.fulfill(json({ ok: false, error: 'Server is down.' }, 500)).catch(() => {});
  await page.reload();
  await expect(page.getByTestId('so-load-error')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await scan(page, '012345678905');
  await expect(page.getByTestId('so-fails')).toContainText(SAME('012345678905'));
  await expect(page.getByTestId('so-label')).toHaveCount(0);
  expect(posts).toEqual([]);
  expect(logged).toBe(2);   // the page's own record of a non-sticker, as on main
  await page.getByTestId('so-fails').getByRole('button', { name: 'Clear' }).click();
  // Not known = the texts from before the ledger.
  await everySituation(page, scanOutHelpFor(false, false));
  expect(src('src/screens/ScanOut.jsx')).toContain('if (ledgerRef.current === true) return readLabel(c);');
});

// ---- Inventory ----
const pairRow = (n, sku, size, more = {}) => ({ id: 880000 + n, vin: `SBM-990708-${String(n).padStart(6, '0')}`, name: `E2E Guide ${sku}`, sku, size, status: 'in_stock', cost: 50, price: null,
  created_at: '2026-12-28T15:00:00Z', created_by: 'e2e', batch_code: 'E2E-GUIDE', supplier_name: 'E2E Guide Supplier', kind: 'receiving', with_box: true, ...more });
const listOf = (rows, ledger) => ({ ok: true, rows, totals: { count: rows.length, totalCost: rows.length * 50, byStatus: rows.length ? { in_stock: rows.length } : {} }, capped: false, limit: 2000, ...(ledger ? { ledger } : {}) });
const SHOES = {
  'E2E-GUIDE-200': { sizes: [{ size: '9', on_hand: 5, committed: 2, available: 3, oversold: 0 }], on_hand: 5, committed: 2, available: 3, oversold: 0,
    holds: [{ id: 1, style_key: 'E2EGUIDE200', size_key: '9', state: 'open', platform: 'kc', platform_order_no: 'KC-8008', ship_by: null }, { id: 2, style_key: 'E2EGUIDE200', size_key: '9', state: 'open', platform: 'ebay', platform_order_no: 'EB-9009', ship_by: null }], held: [{ why: 'no_box', n: 1 }] },
  'E2E-GUIDE-300': { sizes: [{ size: '10', on_hand: 1, committed: 3, available: 0, oversold: 2 }], on_hand: 1, committed: 3, available: 0, oversold: 2, holds: [], held: [] },
};
const ROWS = [pairRow(1, 'E2E-GUIDE-200', '9'), pairRow(2, 'E2E-GUIDE-200', '9'), pairRow(3, 'E2E-GUIDE-300', '10')];

test('Inventory in the browser, ledger NOT started: the old texts, no numbers and no “Orders” box', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let stockCalls = 0;
  await page.route('**/api/items/query*', (route) => route.fulfill(json(listOf(ROWS, null))));
  await page.route('**/api/items/stock', (route) => { stockCalls += 1; return route.fulfill(json({ ok: true, on: false, shoes: {} })); });
  // A link that still carries a ledger filter: the server ignores it where the ledger is not started.
  await page.goto('/inventory?period=all&ledger=oversold');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await expect(page.locator('.inv-trow, .dcard').first()).toBeVisible();
  await expect(page.getByTestId('inv-led')).toHaveCount(0);
  await expect(page.getByTestId('inv-ledger-filter')).toHaveCount(0);
  expect(stockCalls).toBe(0);
  await everySituation(page, inventoryHelpFor(true, false));
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).not.toContainText('On hand');
});

test('Inventory in the browser, ledger started (the PH team’s view): a failed read of the numbers says so, then the filters', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let stockDown = true; const asked = [];
  await page.route('**/api/items/query*', (route) => {
    const f = new URL(route.request().url()).searchParams.get('ledger') || null; asked.push(f);
    const rows = f === 'committed' ? [] : f === 'oversold' ? ROWS.slice(2) : ROWS;
    return route.fulfill(json(listOf(rows, { on: true, filter: f, notListed: f ? ['E2EGUIDE999'] : [], notListedCount: f ? 1 : 0 })));
  });
  await page.route('**/api/items/stock', (route) => (stockDown ? route.fulfill(json({ ok: false, error: 'The numbers on hand and on orders could not be read.' }, 500)) : route.fulfill(json({ ok: true, on: true, shoes: SHOES }))));
  await page.goto(`${PH_PATHS.inventory}?period=all`);
  const fab = page.getByTestId('page-guide');
  const card = page.getByTestId('page-guide-tour');
  // DEFECT FIXED: a failed read of the numbers used to leave the lines bare, with nothing said.
  const err = page.getByTestId('inv-ledger-error');
  await expect(err).toContainText('could not be read (The numbers on hand and on orders could not be read.)');
  await expect(err).toContainText('No numbers are shown on the lines.');
  await expect(page.getByTestId('inv-led')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'numbers_error');
  await fab.click();
  await expect(card).toContainText('The numbers of the shoes could not be read.');
  await expect(card).toContainText('The numbers were not read');
  await page.keyboard.press('Escape');
  stockDown = false;
  await err.getByRole('button', { name: '↻ Try again' }).click();
  await expect(err).toHaveCount(0);
  const led = page.getByTestId('inv-led').first();
  await expect(led).toContainText('On hand 5'); await expect(led).toContainText('Committed 2'); await expect(led).toContainText('Available 3'); await expect(led).toContainText('Unavailable 1');
  await expect(page.getByTestId('inv-led-held').first()).toContainText('1 more pair is not counted as On hand: 1 without a box.');
  await expect(page.getByTestId('inv-led-oversold')).toContainText('Oversold by 2 in size 10');
  await expect(fab).toHaveAttribute('data-help', 'view_only');
  await everySituation(page, inventoryHelpFor(false, true));
  // The tour of the ordinary state reaches the numbers.
  await fab.click();
  const walkTo = async (words) => { for (let n = 0; n < 20 && !(await card.textContent()).includes(words); n += 1) await card.getByRole('button', { name: /Next/ }).click(); await expect(card).toContainText(words); };
  await walkTo('These four numbers are for the whole shoe.');
  await expect(card).not.toContainText('Each size has its own numbers.');
  await page.keyboard.press('Escape');
  // No line is open: the table of sizes is not on the screen, so its step is skipped. Open the line: it is there.
  await expect(page.locator('.szq-ledger')).toHaveCount(0);
  await page.locator('.inv-trow, .dcard').filter({ hasText: 'E2E-GUIDE-200' }).first().locator('.inv-caret, .dcard-top button').first().click();
  const sizes = page.locator('.szq-ledger.szq-table');
  await expect(sizes.locator('thead')).toHaveText('SizeCommittedAvailableOn hand');
  await expect(sizes.locator('.szq-led[data-size="9"]')).toContainText('2 committed');
  await fab.click();
  await walkTo('Each size has its own numbers.');
  await page.keyboard.press('Escape');
  await page.locator('.inv-trow, .dcard').filter({ hasText: 'E2E-GUIDE-200' }).first().locator('.inv-caret, .dcard-top button').first().click();
  await expect(page.locator('.szq-ledger')).toHaveCount(0);

  // A later read that fails keeps the old numbers on the lines, and says they may be old.
  stockDown = true;
  await page.getByTestId('inv-ledger-filter').selectOption('oversold');
  await expect(page).toHaveURL(/ledger=oversold/);
  await expect(page).toHaveURL(/period=all/);
  await expect(err).toContainText('from the last read that worked, and may be old');
  await expect(fab).toHaveAttribute('data-help', 'numbers_error');
  stockDown = false;
  await err.getByRole('button', { name: '↻ Try again' }).click();
  await expect(err).toHaveCount(0);
  // “Oversold”: the filter the server applied, the shoes with no pair in the list, the "?" on the filter.
  await expect(page.getByTestId('inv-ledger-notlisted')).toContainText('1 more shoe matches “Oversold”');
  await expect(fab).toHaveAttribute('data-help', 'orders_oversold');
  await fab.click();
  await expect(card).toContainText('This box filters the list by orders.');
  await page.keyboard.press('Escape');
  // “Has committed pairs” with no pair in the list: the exact reason the list is empty.
  await page.getByTestId('inv-ledger-filter').selectOption('committed');
  await expect(page.locator('.inv-empty')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'orders_empty');
  await fab.click();
  await expect(card).toContainText('These shoes match the filter, but the list holds no pair of them.');
  await page.keyboard.press('Escape');
  await page.getByTestId('inv-ledger-filter').selectOption('');
  await expect(fab).toHaveAttribute('data-help', 'view_only');
  expect(asked).toEqual(expect.arrayContaining([null, 'oversold', 'committed']));
});

test('Inventory in the browser, ledger started: a shipped pair names the order it left for, and the "?" follows', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const vin = 'SBM-990708-000009';
  let ledger = { on: true, filter: null, notListed: [], notListedCount: 0 };
  await page.route('**/api/items/query*', (route) => route.fulfill(json(listOf(ROWS, ledger))));
  await page.route('**/api/items/stock', (route) => route.fulfill(json({ ok: true, on: true, shoes: SHOES })));
  await page.route('**/api/items/lookup*', (route) => route.fulfill(json({ ok: true, item: { ...pairRow(9, 'E2E-GUIDE-200', '9'), vin, status: 'shipped' }, events: [], provenance: null, payout: null,
    leftFor: { platform: 'alias', order_no: 'AL-3003', at: '2026-12-29T18:30:00Z' } })));
  await page.goto(`/inventory?period=all&vin=${vin}`);
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('item-left-for')).toContainText('This pair left for GOAT / Alias order AL-3003 on');
  await expect(page.getByTestId('item-left-for')).toContainText('EST');
  await expect(fab).toHaveAttribute('data-help', 'detail_left_for');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is the order the pair left for.');
  await page.keyboard.press('Escape');

  // The same pair where the list says the ledger is not started: the text from before the ledger.
  ledger = null;
  await page.reload();
  await expect(page.getByTestId('item-left-for')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'detail_closed');
  await everySituation(page, inventoryHelpFor(true, false));
});

test.describe('Inventory on a phone (390 px), ledger started', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the four numbers have their names, and a shoe with 14 sizes keeps its size table inside the card', async ({ page }) => {
    test.slow();
    page.on('pageerror', (err) => { throw err; });
    await loginAs(page, 'warehouse');
    const SIZES = ['4', '4.5', '5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10.5', '13'];
    const rows = SIZES.map((z, n) => pairRow(100 + n, 'E2E-GUIDE-400', z));
    const shoe = { sizes: SIZES.map((z, n) => ({ size: z, on_hand: 12, committed: n === 3 ? 14 : n % 2, available: n === 3 ? 0 : 12 - (n % 2), oversold: n === 3 ? 2 : 0 })),
      on_hand: 168, committed: 20, available: 150, oversold: 2, holds: [], held: [{ why: 'issue', n: 3 }] };
    await page.route('**/api/items/query*', (route) => route.fulfill(json(listOf(rows, { on: true, filter: null, notListed: [], notListedCount: 0 }))));
    await page.route('**/api/items/stock', (route) => route.fulfill(json({ ok: true, on: true, shoes: { 'E2E-GUIDE-400': shoe } })));
    await page.goto('/inventory?period=all');
    const cardEl = page.locator('.dcard').first();
    const led = cardEl.getByTestId('inv-led');
    for (const label of ['Unavailable', 'Committed', 'Available', 'On hand']) await expect(led.getByText(label, { exact: true })).toBeVisible();
    await expect(led).toContainText('Unavailable 3');
    await cardEl.locator('.dcard-top button').click();
    const table = cardEl.locator('.szq-ledger.szq-table');
    await expect(table.locator('.szq-led')).toHaveCount(14);
    await expect(table.locator('.szq-led[data-size="5.5"]')).toContainText('Oversold by 2');
    // Nothing is wider than the phone, and the table is not wider than its card.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    const fits = await page.evaluate(() => { const t = document.querySelector('.szq-table'); const c = t.closest('.dcard'); return t.getBoundingClientRect().right <= c.getBoundingClientRect().right + 1; });
    expect(fits).toBe(true);
    // The Committed buttons take the keyboard and show where the focus is.
    const com = table.locator('.szq-led[data-size="4.5"] .szq-led-com');
    await table.locator('.szq-led[data-size="4.5"] .szq-chip').focus();
    await page.keyboard.press('Tab');
    expect(await com.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none')).toBe(true);
    const h = await com.evaluate((el) => el.getBoundingClientRect().height);
    console.log(`[phone] height of a size's Committed button: ${Math.round(h)} px`);
  });
});
