// The "?" guide on POIZON (Orders + Prices), KicksCrew and Temu Reprice
// (docs/context/page-guide.md), and the fixes the scenario QA asked for. Pure rules first, then
// a browser pass on each page. Every endpoint of the three pages is answered by the test
// itself: nothing here can reach Shopify, KicksCrew, POIZON or Temu, and a KicksCrew send that
// is not a preview is only ever answered by the stub.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { loginAs } from './helpers/auth.js';
import { POIZON_ORDERS_HELP, poizonOrdersHelpKey, poizonOrdersTour, POIZON_PRICES_HELP, poizonPricesHelpKey, poizonPricesTour, POIZON_ORDERS_CAP } from '../src/lib/help/poizon.js';
import { KICKSCREW_HELP, KICKSCREW_HELP_READ, kicksCrewHelp, kicksCrewHelpKey, kicksCrewTour, KC_GUIDE_SEND_MAX } from '../src/lib/help/kickscrew.js';
import { TEMU_REPRICE_HELP, temuRepriceHelpKey, temuRepriceTour } from '../src/lib/help/temuReprice.js';
import { POIZON_ORDER_STATES } from '../src/lib/pickList.js';
import { KC_STATUS, kcCompare, kcSubmitPlan, kcListingRow, kcStyleKey } from '../src/lib/kicksCrew.js';
import { KC_SEND_MAX } from '../api/_lib/kickscrew-submit.js';
import { buildXlsx } from '../src/lib/xlsx.js';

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
const allText = (HELP, tour) => Object.entries(HELP).flatMap(([k, h]) => [h.title, h.why, ...h.steps, h.tip || '', ...tour(k).flatMap((x) => [x.title, ...x.points])]).join('\n');
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('the texts: complete sentences, a tour for every key, the page’s own labels quoted', () => {
  checkTexts(POIZON_ORDERS_HELP, poizonOrdersTour);
  checkTexts(POIZON_PRICES_HELP, poizonPricesTour);
  checkTexts(KICKSCREW_HELP, kicksCrewTour);
  checkTexts(KICKSCREW_HELP_READ, kicksCrewTour);
  checkTexts(TEMU_REPRICE_HELP, temuRepriceTour);
  // POIZON's order states and KicksCrew's statuses are quoted as the screen shows them.
  const orders = allText(POIZON_ORDERS_HELP, poizonOrdersTour);
  for (const [label] of Object.values(POIZON_ORDER_STATES)) expect(orders, label).toContain(`“${label}”`);
  expect(orders).toContain(POIZON_ORDERS_CAP.toLocaleString('en-US'));
  for (const HELP of [KICKSCREW_HELP, KICKSCREW_HELP_READ]) {
    const kc = allText(HELP, kicksCrewTour);
    for (const s of Object.values(KC_STATUS)) expect(kc, s.label).toContain(`“${s.label}”`);
    for (const tab of ['Needs attention', 'Oversell check', 'Not on KicksCrew', 'Catalogue gaps', 'Everything']) expect(kc, tab).toContain(`“${tab}”`);
    expect(kc).toContain(`at most ${KC_SEND_MAX} sizes`);
  }
  expect(KC_GUIDE_SEND_MAX).toBe(KC_SEND_MAX);
  // No markup percent is stated as a fact on the two file tools: the reader is sent to the box.
  for (const text of [allText(POIZON_PRICES_HELP, poizonPricesTour), allText(TEMU_REPRICE_HELP, temuRepriceTour)]) {
    expect(text).not.toMatch(/\d\s?%/);
    expect(text).not.toMatch(/\b1[25] percent\b/);
    expect(text).toContain('“Markup over market”');
  }
});

test('KicksCrew: each reader gets only its own texts', () => {
  expect(kicksCrewHelp(true)).toBe(KICKSCREW_HELP);
  expect(kicksCrewHelp(false)).toBe(KICKSCREW_HELP_READ);
  expect(KICKSCREW_HELP.preview).toBeTruthy();
  expect(KICKSCREW_HELP.preview_read).toBeUndefined();
  expect(KICKSCREW_HELP_READ.preview).toBeUndefined();
  expect(KICKSCREW_HELP_READ.preview_read).toBeTruthy();
  // An account that cannot write is never told to press the send button or to save a count.
  const read = Object.values(KICKSCREW_HELP_READ).flatMap((h) => [h.title, h.why, ...h.steps, h.tip || '']).join('\n');
  expect(read).not.toMatch(/Press the button that starts with “Send”/);
  expect(read).not.toMatch(/Saving in that box sets the quantity/);
  expect(read).toContain('Sending needs an admin, or the “Connect integrations” privilege.');
  // Every key the rule can give has a text for the reader it is given to.
  for (const canSend of [true, false]) {
    const HELP = kicksCrewHelp(canSend);
    const base = { loaded: true, read: true, canSend, sendEnabled: true, inTab: 2, shown: 2 };
    for (const s of [{}, { error: true }, { ...base, sending: true }, { ...base, plan: true }, { ...base, plan: true, sendEnabled: false }, { ...base, sendErr: 'unknown' }, { ...base, sendErr: 'refused' },
      { ...base, planError: true }, { ...base, error: true }, { ...base, result: 'ok' }, { ...base, result: 'problem' }, { ...base, configured: false }, { ...base, reading: true }, { ...base, readFailed: true },
      { ...base, read: false }, { ...base, note: true }, { ...base, tab: 'missing', picked: 1 }, { ...base, tab: 'missing', picked: 1, pctBad: true }, { ...base, shown: 0 }, { ...base, shown: 0, inTab: 0 },
      ...['attention', 'oversell', 'missing', 'catalogue', 'all', 'nonsense'].map((tab) => ({ ...base, tab }))]) expect(HELP[kicksCrewHelpKey(s)], JSON.stringify(s)).toBeTruthy();
  }
});

test('POIZON orders guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, configured: true, orders: 4, shown: 2, filter: 'to_ship' };
  expect(poizonOrdersHelpKey({})).toBe('loading');
  expect(poizonOrdersHelpKey({ error: true })).toBe('load_error');
  expect(poizonOrdersHelpKey({ ...list, error: true, picked: 2, reading: true })).toBe('error');
  expect(poizonOrdersHelpKey({ ...list, picked: 2, reading: true, capped: true })).toBe('picked');
  expect(poizonOrdersHelpKey({ ...list, configured: false, never: true, shown: 0, orders: 0 })).toBe('not_set_up');
  expect(poizonOrdersHelpKey({ ...list, reading: true, syncError: true })).toBe('reading');
  expect(poizonOrdersHelpKey({ ...list, syncError: true, never: true })).toBe('sync_failed');
  expect(poizonOrdersHelpKey({ ...list, never: true, shown: 0, orders: 0 })).toBe('never');
  expect(poizonOrdersHelpKey({ ...list, shown: 0, orders: 0 })).toBe('empty_period');
  expect(poizonOrdersHelpKey({ ...list, shown: 0 })).toBe('nothing_to_ship');
  expect(poizonOrdersHelpKey({ ...list, shown: 0, searching: true })).toBe('nothing_matches');
  expect(poizonOrdersHelpKey({ ...list, shown: 0, filter: 'shipped' })).toBe('nothing_matches');
  expect(poizonOrdersHelpKey({ ...list, capped: true, more: true })).toBe('capped');
  expect(poizonOrdersHelpKey({ ...list, more: true })).toBe('catching_up');
  expect(poizonOrdersHelpKey(list)).toBe('to_ship');
  expect(poizonOrdersHelpKey({ ...list, filter: 'all' })).toBe('ready');
});

test('POIZON prices + Temu guides: the key follows the three steps', () => {
  for (const [key, has] of [[poizonPricesHelpKey, 'hasExport'], [temuRepriceHelpKey, 'hasTemu']]) {
    const both = { [has]: true, hasInv: true, jobs: 5 };
    expect(key({})).toBe('start');
    expect(key({ [has]: true })).toBe('one_file');
    expect(key({ hasInv: true })).toBe('one_file');
    expect(key({ ...both, fileError: true, result: true })).toBe('file_error');
    expect(key({ ...both, jobs: 0 })).toBe('nothing_to_price');
    expect(key(both)).toBe('prices_needed');
    expect(key({ ...both, running: true, failed: 2, markupBad: true })).toBe('prices_running');
    expect(key({ ...both, failed: 2, markupBad: true })).toBe('prices_failed');
    expect(key({ ...both, markupBad: true, pricesDone: true })).toBe('markup_bad');
    expect(key({ ...both, pricesDone: true })).toBe('ready_to_build');
    expect(key({ ...both, pricesDone: true, result: true, blocked: true, nothing: true })).toBe('result_blocked');
    expect(key({ ...both, pricesDone: true, result: true, nothing: true })).toBe('result_nothing');
    expect(key({ ...both, pricesDone: true, result: true })).toBe('result');
  }
  const pz = { hasExport: true, hasInv: true, jobs: 5, pricesDone: true };
  expect(poizonPricesHelpKey({ ...pz, templateError: true })).toBe('template_error');
  expect(poizonPricesHelpKey({ ...pz, templateError: true, markupBad: true })).toBe('markup_bad');
  expect(poizonPricesHelpKey({ ...pz, result: true, overLimit: 1 })).toBe('result_limit');
  expect(temuRepriceHelpKey({ hasTemu: true, hasInv: true, jobs: 5, pricesDone: true, result: true, parts: 2 })).toBe('result_parts');
  expect(temuRepriceHelpKey({ hasTemu: true, hasInv: true, jobs: 5, pricesDone: true, result: true, parts: 1 })).toBe('result');
});

test('KicksCrew guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, read: true, configured: true, sendEnabled: true, canSend: true, tab: 'attention', inTab: 3, shown: 3 };
  expect(kicksCrewHelpKey({})).toBe('loading');
  expect(kicksCrewHelpKey({ error: true })).toBe('load_error');
  // What the person is doing wins: a send in flight, then an open preview.
  expect(kicksCrewHelpKey({ ...list, sending: true, plan: true, error: true })).toBe('sending');
  expect(kicksCrewHelpKey({ ...list, plan: true, error: true, sendErr: 'unknown' })).toBe('preview');
  expect(kicksCrewHelpKey({ ...list, plan: true, canSend: false })).toBe('preview_read');
  expect(kicksCrewHelpKey({ ...list, plan: true, sendEnabled: false })).toBe('preview_off');
  expect(kicksCrewHelpKey({ ...list, plan: true, sendEnabled: false, canSend: false })).toBe('preview_off');
  expect(kicksCrewHelpKey({ ...list, sendErr: 'unknown', error: true, planError: true })).toBe('send_unknown');
  expect(kicksCrewHelpKey({ ...list, sendErr: 'refused', error: true })).toBe('send_refused');
  expect(kicksCrewHelpKey({ ...list, planError: true, error: true })).toBe('preview_error');
  expect(kicksCrewHelpKey({ ...list, error: true, result: 'problem' })).toBe('error');
  expect(kicksCrewHelpKey({ ...list, result: 'problem', reading: true })).toBe('sent_problem');
  expect(kicksCrewHelpKey({ ...list, result: 'ok', reading: true })).toBe('sent');
  expect(kicksCrewHelpKey({ ...list, configured: false, read: false })).toBe('not_set_up');
  expect(kicksCrewHelpKey({ ...list, reading: true, readFailed: true })).toBe('reading');
  expect(kicksCrewHelpKey({ ...list, readFailed: true, read: false })).toBe('read_failed');
  expect(kicksCrewHelpKey({ ...list, read: false })).toBe('not_read');
  expect(kicksCrewHelpKey({ ...list, note: true, shown: 0 })).toBe('saved');
  expect(kicksCrewHelpKey({ ...list, tab: 'missing', picked: 2, pctBad: true })).toBe('pct_bad');
  expect(kicksCrewHelpKey({ ...list, tab: 'missing', picked: 2, shown: 0 })).toBe('missing_ticked');
  expect(kicksCrewHelpKey({ ...list, tab: 'missing', pctBad: true })).toBe('missing');
  expect(kicksCrewHelpKey({ ...list, shown: 0 })).toBe('empty_search');
  expect(kicksCrewHelpKey({ ...list, shown: 0, inTab: 0 })).toBe('empty_tab');
  for (const tab of ['attention', 'oversell', 'missing', 'catalogue', 'all']) expect(kicksCrewHelpKey({ ...list, tab })).toBe(tab);
  expect(kicksCrewHelpKey({ ...list, tab: 'nonsense' })).toBe('attention');
});

/* ------------------------------------ browser ------------------------------------ */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const clearPrices = (page) => page.evaluate(() => { try { Object.keys(localStorage).filter((k) => k.startsWith('reprice:')).forEach((k) => localStorage.removeItem(k)); } catch { /* */ } });
const priceRoute = (page, market) => page.route('**/api/ebay-reprice/prices', async (route) => {
  const { jobs } = route.request().postDataJSON();
  await route.fulfill({ json: { ok: true, results: jobs.map((j) => ({ ...j, status: 'ok', valueCents: market[`${j.sku}|${j.size}`] ?? 7000, rank: 1, label: 'e2e' })) } });
});

const line = (o = {}) => ({ title: 'Nike Dunk Low Retro White Black Panda (DD1391-100)', size: '9', sku: '10100001', qty: 1, current: 1, unfulfilled: 1, ...o });
const order = (n, o = {}) => ({ shopify_order_id: `gid://shopify/Order/99${n}`, order_no: `2131522693083329${n}`, ordered_at: new Date(Date.now() - 3600_000).toISOString(),
  cancelled_at: null, closed_at: null, fulfillment_status: 'UNFULFILLED', financial_status: 'PAID', lines: [line()], tracking: [], ...o });
const ordersAnswer = (o = {}) => ({ ok: true, orders: [order(1), order(2, { fulfillment_status: 'FULFILLED', lines: [line({ unfulfilled: 0 })] })],
  sync: { state: 'done', lastAt: new Date().toISOString(), read: 10, found: 2 }, configured: true, auto: false, ...o });

test('POIZON: a failed first read is not “no orders”; the "?" follows Orders, then Prices, and there is only one', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  let fail = true; let posts = 0;
  await page.route('**/api/poizon/orders**', (r) => {
    if (r.request().method() === 'POST') { posts += 1; return r.fulfill(json({ ok: true, started: true })); }
    return r.fulfill(fail ? json({ ok: false, error: 'Server is down.' }, 500) : json(ordersAnswer()));
  });
  await priceRoute(page, { 'AA1111-100|10': 7000, 'BB2222-200|9': 9000 });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/poizon');
  const fab = page.getByTestId('page-guide');
  // It used to read "No POIZON orders in this period." under the red message.
  await expect(page.getByTestId('pzo-load-failed')).toBeVisible();
  await expect(page.locator('[data-poizon-orders]')).not.toContainText('No POIZON orders in this period');
  await expect(page.getByTestId('pzo-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('tr[data-order]')).toHaveCount(1);
  await expect(page.getByTestId('pzo-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'to_ship');
  await expect(page.locator('[data-poizon-orders]')).toContainText('every order of the last 60 days still to ship');
  // The tour lights a part of the page and names it.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is how new orders are read.');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  // Ticks, then the reasons a list is empty.
  await page.getByLabel(/^Pick order/).check();
  await expect(fab).toHaveAttribute('data-help', 'picked');
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByLabel('Search POIZON orders').fill('zzzz');
  await expect(fab).toHaveAttribute('data-help', 'nothing_matches');
  await page.getByLabel('Search POIZON orders').fill('');
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  expect(posts).toBe(0);

  // Prices: the other section has its own guide, and it is the only "?" on the page.
  await clearPrices(page);
  await page.getByRole('tab', { name: 'Prices' }).click();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'start');
  const csv = 'Product Name,Size,Style ID,SKU\nNike Heritage Vulc,10,AA1111-100,10128151\nNike Vomero,9,BB2222-200,10128153\n';
  await page.locator('#pz-export').setInputFiles({ name: 'x.xlsx', mimeType: XLSX, buffer: Buffer.from(csv) });
  await expect(fab).toHaveAttribute('data-help', 'file_error');
  const HEAD = ['Seller SPU ID', 'Seller SKU ID', 'Status', 'Reason for Unready to List', 'Article Number/Style ID', 'Size', 'Currency', 'Expected Price (Tax-Exclusive)', 'Item Name', 'Barcode', 'Price Update Method'];
  const EXPORT = buildXlsx({ sheetName: 'ExportCommodity|10', columns: HEAD.map((label) => ({ label })), rows: [
    ['9001', '49714395807935', 'Listed', '', 'AA1111-100', '10', 'USD', '175.00', 'Nike Heritage Vulc', '10128151', 'Update via API'],
    ['9003', '49714395807937', 'Listed', '', 'BB2222-200', '9', 'USD', '300.00', 'Nike Vomero', '10128153', 'Update via API']] });
  await page.locator('#pz-export').setInputFiles({ name: 'Export Smart Listing20261118.xlsx', mimeType: XLSX, buffer: Buffer.from(EXPORT) });
  await expect(fab).toHaveAttribute('data-help', 'one_file');
  await page.locator('#pz-inv').setInputFiles({ name: 'StoreInventoryReport.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(fab).toHaveAttribute('data-help', 'prices_needed');
  await page.getByRole('button', { name: 'Fetch prices' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready_to_build', { timeout: 30_000 });
  await page.getByLabel('Markup percent').fill('');
  await expect(fab).toHaveAttribute('data-help', 'markup_bad');
  await expect(page.getByRole('button', { name: 'Build upload file' })).toBeDisabled();
  await page.getByLabel('Markup percent').fill('10');
  await page.getByRole('button', { name: 'Build upload file' }).click();
  await expect(page.locator('.er-verify.pass')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'result');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is what the last build did.');
  await expect(page.getByTestId('page-guide-tour')).toContainText('They send nothing to POIZON.');
});

const sv = (style, size, qty, price = '120.00') => ({ variant_id: `${style}-${size}`, product_id: `p-${style}`, product_title: `Shoe ${style}`, status: 'ACTIVE', sku: `S${style}${size}`, size, price, qty, style });
const kl = (id, model, us, qty, price = 100) => kcListingRow({ id, model_no: model, size: us, size_system: 'US', size_values: [{ size: us, size_system: 'US' }], qty, price, is_lowest: true });
const ct = (model, sizes) => ({ style_key: kcStyleKey(model), model_no: model, found: true, gender: 'mens', sizes: sizes.map((us) => ({ us })), checked_at: new Date().toISOString() });
const CMP = kcCompare({ shopify: [sv('AAA-001', '9', 1), sv('AAA-001', '10', 2, '119.20')], listings: [kl('1', 'AAA-001', '9', 1)], catalog: [ct('AAA-001', ['9', '10'])] });
const kcAnswer = (o = {}) => ({ ok: true, rows: CMP.rows, summary: CMP.summary, sync: { state: 'ok', lastOk: { at: new Date().toISOString(), by: 'e2e', listings: 1 } }, configured: true, sendEnabled: true, auto: false, shopifyVariants: 2, ...o });
const WHOLE = { ok: true, dryRun: false, pct: 100, items: [{ key: 'AAA001|10' }], skipped: [], sent: 1, failed: 0, uncertain: 0, notAttempted: 0, stopped: null, auditFailed: false, errors: [], lines: [{ key: 'AAA001|10', outcome: 'accepted' }] };

test('KicksCrew (admin): a failed first read says so; an emptied price and a failed preview give their reason; the "?" follows the send', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  let fail = true; let previewFails = true; let sends = 0;
  await page.route('**/api/kickscrew/listings', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill(json({ ok: true, started: true }));
    return route.fulfill(fail ? json({ ok: false, error: 'Could not build the KicksCrew compare.' }, 500) : json(kcAnswer()));
  });
  await page.route('**/api/kickscrew/submit', (route) => {
    const body = route.request().postDataJSON();
    if (body.dryRun === false) { sends += 1; return route.fulfill(json(WHOLE)); }           // the stub's answer: nothing reaches KicksCrew
    if (previewFails) return route.fulfill(json({ ok: false, nothingSent: true, error: 'Rate limit exceeded.' }, 429));
    return route.fulfill(json({ ok: true, dryRun: true, pct: 100, ...kcSubmitPlan(CMP.rows, body.keys) }));
  });
  await page.route('**/api/kickscrew/qty', (route) => route.fulfill(json({ ok: false, error: 'not in this test' }, 500)));
  await page.route('**/api/kickscrew/fix', (route) => route.fulfill(json({ ok: false, error: 'not in this test' }, 500)));
  page.on('dialog', (d) => d.accept());
  await loginAs(page, 'admin');
  await page.goto('/kickscrew');
  const fab = page.getByTestId('page-guide');
  // It used to read "Loading…" twice, for ever, under the red message.
  await expect(page.getByTestId('kc-load-failed')).toBeVisible();
  await expect(page.getByTestId('kc-loading')).toHaveCount(0);
  await expect(page.locator('[data-kc-sync]')).not.toContainText('Loading');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('[data-kc-table]')).toBeVisible();
  await expect(page.getByTestId('kc-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'attention');
  await page.getByRole('tab', { name: /Oversell check/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'empty_tab');
  await page.getByRole('tab', { name: /Not on KicksCrew/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'missing');
  await page.locator('[data-kc-submit] input[type=checkbox]').check();
  await expect(fab).toHaveAttribute('data-help', 'missing_ticked');
  // An emptied price box is refused WITH the reason (it used to only grey the button out).
  const pct = page.getByLabel('Percent of the Shopify price');
  await pct.fill('');
  await expect(page.locator('[data-kc-pct-bad]')).toContainText('from 50 to 300');
  await expect(page.getByRole('button', { name: /^Preview/ })).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'pct_bad');
  await pct.fill('100');
  await expect(page.locator('[data-kc-pct-bad]')).toHaveCount(0);
  // A preview that fails keeps its reason on screen (a background re-read used to wipe it).
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(page.locator('[data-kc-plan-error]')).toContainText('The preview was not made. Rate limit exceeded. Nothing was sent.');
  await expect(fab).toHaveAttribute('data-help', 'preview_error');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('[data-kc-plan-error]')).toBeVisible();
  previewFails = false;
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(page.locator('[data-kc-plan]')).toContainText('nothing has been sent yet');
  await expect(page.locator('[data-kc-plan-error]')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'preview');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is what would be listed.');
  await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('creates the listings on the live KicksCrew account after you confirm');
  await page.keyboard.press('Escape');
  expect(sends).toBe(0);
  // The send (answered by the stub): its result stays until it is dismissed.
  await page.getByRole('button', { name: /Send 1 to KicksCrew/ }).click();
  await expect(page.locator('[data-kc-result]')).toContainText('KicksCrew accepted 1 of 1 listing');
  await expect(fab).toHaveAttribute('data-help', 'sent');
  expect(sends).toBe(1);
  await page.locator('[data-kc-result]').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.locator('[data-kc-result]')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'missing');
});

test('KicksCrew (PH, no privilege): the preview text is the reader’s, and no text tells them to send', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  let sends = 0;
  await page.route('**/api/kickscrew/listings', (route) => route.fulfill(json(route.request().method() === 'GET' ? kcAnswer() : { ok: true, started: true })));
  await page.route('**/api/kickscrew/submit', (route) => {
    const body = route.request().postDataJSON();
    if (body.dryRun === false) { sends += 1; return route.fulfill(json({ ok: false, nothingSent: true, error: 'refused in this test' }, 403)); }
    return route.fulfill(json({ ok: true, dryRun: true, pct: 100, ...kcSubmitPlan(CMP.rows, body.keys) }));
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/kickscrew?tab=missing');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'missing');
  await page.locator('[data-kc-submit] input[type=checkbox]').check();
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(page.locator('[data-kc-plan]')).toContainText('Sending needs an admin');
  await expect(page.getByRole('button', { name: /to KicksCrew$/ })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'preview_read');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText('your account cannot send');
  await expect(sheet).not.toContainText('The preview is open, and nothing has been sent yet.');
  await page.keyboard.press('Escape');
  expect(sends).toBe(0);
});

test('Temu Reprice: the "?" follows files → prices → the built file', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  const TEMPLATE = fs.readFileSync(new URL('./fixtures/temu-pricing-template.xlsx', import.meta.url));
  const INVENTORY = 'SKU,Style ID,Product Name\nT-ACC,AA1111-100,Nike Heritage Vulc\nT-PROP,BB2222-200,Nike Vomero\nT-ONLY,BB2222-200,Nike Vomero\nT-HIGH,AA1111-100,Nike Heritage Vulc\nT-NOSZ,AA1111-100,Nike Heritage Vulc\n';
  await priceRoute(page, { 'AA1111-100|10': 7000, 'BB2222-200|8.5': 9000, 'BB2222-200|9': 9000, 'AA1111-100|11': 7000, 'CC3333-300|11.5': 10435 });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/temu-reprice');
  await clearPrices(page);
  await page.reload();
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');
  await page.locator('#tr-temu').setInputFiles({ name: 'x.xlsx', mimeType: 'text/csv', buffer: Buffer.from(INVENTORY) });
  await expect(fab).toHaveAttribute('data-help', 'file_error');
  await page.locator('#tr-temu').setInputFiles({ name: 'Traffic boost opportunity_1795113600672.xlsx', mimeType: XLSX, buffer: TEMPLATE });
  await expect(fab).toHaveAttribute('data-help', 'one_file');
  await page.locator('#tr-inv').setInputFiles({ name: 'StoreInventoryReport.csv', mimeType: 'text/csv', buffer: Buffer.from(INVENTORY) });
  await expect(fab).toHaveAttribute('data-help', 'prices_needed');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This step looks up today’s market prices.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Fetch prices' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready_to_build', { timeout: 30_000 });
  await page.getByLabel('Markup percent').fill('abc');
  await expect(fab).toHaveAttribute('data-help', 'markup_bad');
  await page.getByLabel('Markup percent').fill('15');
  await page.getByRole('button', { name: 'Build Temu file' }).click();
  await expect(page.locator('.er-verify.pass')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'result');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('They send nothing to Temu.');
});
