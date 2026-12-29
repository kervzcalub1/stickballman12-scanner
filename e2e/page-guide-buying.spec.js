// The "?" guide on Buying Requests - the list and one open request (docs/context/page-guide.md)
// - and the fixes the scenario QA asked for. Pure rules first, then browser passes. The browser
// tests answer the cart calls themselves, so they do not depend on the local data.
//
// The point of most of this file: the page has FIVE kinds of reader (a buyer, staff with no
// buying duty, an approver, the gift card desk, an auditor), and "Every situation" lists every
// key of the help object the mount is given. So each reader gets its own object, and these
// tests fail the day a text for one reader becomes reachable by another.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import './helpers/auth.js';   // loads .env, so signToken has the server's SESSION_SECRET
import {
  BUY_CARTS_BUYER_HELP, BUY_CARTS_STAFF_HELP, BUY_CARTS_AUDITOR_HELP, BUY_CARTS_CAP,
  buyCartsHelpFor, buyCartsHelpKey, buyCartsTourFor,
} from '../src/lib/help/buyCarts.js';
import { BUY_CART_BUYER_HELP, BUY_CART_STAFF_HELP, buyCartHelpFor, buyCartHelpKey, buyCartTourFor, buyCartFallback } from '../src/lib/help/buyCart.js';
import { CART_SKU_SEARCH_MIN } from '../src/lib/buycartRules.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour, who) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], `${who} ${k}`).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, `${who} ${k}`).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${who} ${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, `${who} ${k}`).toBeGreaterThan(0);
    expect(steps.every(Boolean), `${who} ${k}: a tour part that does not exist`).toBeTruthy();
    expect(new Set(steps.map((x) => x.sel)).size, `${who} ${k}`).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${who} ${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${who} ${k}: ${t}`).toBeTruthy();
    }
  }
}
// Everything one reader can open: every text of its object, and every tour step of every key.
const everything = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const STAFF_READERS = [];
for (const approve of [false, true]) for (const issue of [false, true]) for (const audit of [false, true]) STAFF_READERS.push({ approve, issue, audit });
const READERS = [{ isBuyer: true }, ...STAFF_READERS];
const name = (r) => (r.isBuyer ? 'buyer' : `staff${r.approve ? '+approve' : ''}${r.issue ? '+cards' : ''}${r.audit ? '+audit' : ''}`);

test('buying list guide: the key follows the screen, in priority order', () => {
  const staff = { loaded: true, rows: 5, view: 'open' };
  const buyer = { ...staff, isBuyer: true };
  expect(buyCartsHelpKey({})).toBe('loading');
  expect(buyCartsHelpKey({ loadError: true })).toBe('load_error');
  // What was not done, then what the person is doing, then a search that is not used.
  expect(buyCartsHelpKey({ ...staff, error: true, picked: true, skuShort: true })).toBe('error');
  expect(buyCartsHelpKey({ ...staff, picked: true, skuShort: true, filter: 'submitted' })).toBe('selected');
  expect(buyCartsHelpKey({ ...staff, skuShort: true, filter: 'submitted' })).toBe('sku_short');
  // The exact reason the list is empty.
  expect(buyCartsHelpKey({ ...staff, rows: 0, sku: true, filter: 'approved', buyer: true })).toBe('empty_sku');
  expect(buyCartsHelpKey({ ...staff, rows: 0, filter: 'approved', buyer: true })).toBe('empty_queue');
  expect(buyCartsHelpKey({ ...staff, rows: 0, buyer: true })).toBe('empty_buyer');
  for (const [view, key] of [['open', 'empty_open'], ['done', 'empty_done'], ['all', 'empty_all']]) {
    expect(buyCartsHelpKey({ ...staff, rows: 0, view })).toBe(key);
    expect(buyCartsHelpKey({ ...buyer, rows: 0, view })).toBe(key);
  }
  expect(buyCartsHelpKey({ ...staff, rows: BUY_CARTS_CAP, sku: true })).toBe('capped');
  expect(buyCartsHelpKey({ ...staff, sku: true, filter: 'funded' })).toBe('sku');
  expect(buyCartsHelpKey({ ...staff, filter: 'receipted', canAudit: true })).toBe('queue_audit');
  expect(buyCartsHelpKey({ ...staff, filter: 'receipted' })).toBe('queue');
  expect(buyCartsHelpKey({ ...staff, filter: 'submitted', canAudit: true })).toBe('queue');
  expect(buyCartsHelpKey({ ...staff, buyer: true })).toBe('buyer');
  expect(buyCartsHelpKey({ ...staff, view: 'done' })).toBe('done');
  expect(buyCartsHelpKey({ ...staff, view: 'all' })).toBe('all');
  expect(buyCartsHelpKey(staff)).toBe('ready');
  // A buyer never gets a pile, a buyer-box or a take-it key, whatever the URL says.
  expect(buyCartsHelpKey({ ...buyer, filter: 'receipted', buyer: true, canAudit: true })).toBe('ready');
  expect(buyCartsHelpKey({ ...buyer, rows: 0, filter: 'receipted', buyer: true })).toBe('empty_open');
});

test('one request guide: the key follows the stage of the request, for each reader', () => {
  const k = (reader, s) => buyCartHelpKey({ loaded: true, ...reader, ...s });
  const B = { isBuyer: true }; const none = {}; const A = { approve: true }; const G = { issue: true }; const U = { audit: true };
  expect(buyCartHelpKey({})).toBe('loading');
  expect(buyCartHelpKey({ loadError: true, isBuyer: true })).toBe('load_error');
  expect(k(A, { error: true, status: 'submitted', pending: 2 })).toBe('error');
  // The buyer.
  expect(k(B, { status: 'draft' })).toBe('b_start');
  expect(k(B, { status: 'submitted', pending: 2 })).toBe('b_adding');
  expect(k(B, { status: 'denied' })).toBe('b_adding');
  expect(k(B, { status: 'approved', listClosed: true })).toBe('b_closed');
  expect(k(B, { status: 'denied', listClosed: true })).toBe('b_denied');
  expect(k(B, { status: 'funded', listClosed: true, short: true })).toBe('b_funded');
  expect(k(B, { status: 'receipted', receiptUnread: true })).toBe('b_receipt_unread');
  expect(k(B, { status: 'receipted' })).toBe('b_pack_start');
  expect(k(B, { status: 'audited', hasPo: true, unpacked: 3 })).toBe('b_packing');
  expect(k(B, { status: 'audited', hasPo: true })).toBe('b_shipping');
  expect(k(B, { status: 'closed' })).toBe('b_done');
  expect(k(B, { status: 'cancelled' })).toBe('b_ended');
  expect(k(B, { status: 'written_off' })).toBe('b_ended');
  // Staff with no buying duty: always who it is waiting for.
  expect(k(none, { status: 'draft' })).toBe('s_draft');
  expect(k(none, { status: 'submitted', pending: 1 })).toBe('s_deciding');
  expect(k(none, { status: 'approved' })).toBe('s_list_open');
  expect(k(none, { status: 'denied', listClosed: true })).toBe('s_denied');
  expect(k(none, { status: 'approved', listClosed: true })).toBe('s_cards');
  expect(k(G, { status: 'approved', listClosed: true, companyCard: true })).toBe('s_company_card');
  expect(k(none, { status: 'funded', pending: 1, short: true, listClosed: true })).toBe('s_funded');
  expect(k(none, { status: 'receipted', receiptUnread: true })).toBe('s_receipt_unread');
  expect(k(none, { status: 'receipted', allDone: true, goodsDone: true, hasPo: true })).toBe('s_shipment');
  expect(k(none, { status: 'closed' })).toBe('s_done');
  expect(k(none, { status: 'written_off' })).toBe('s_ended');
  // An approver.
  expect(k(A, { status: 'submitted', pending: 1 })).toBe('a_decide');
  expect(k(A, { status: 'approved', listClosed: true })).toBe('s_cards');
  expect(k(A, { status: 'funded', pending: 1 })).toBe('a_funded_decide');
  expect(k(A, { status: 'funded' })).toBe('a_funded');
  expect(k(A, { status: 'receipted', receiptUnread: true })).toBe('d_receipt_unread');
  expect(k(A, { status: 'receipted' })).toBe('a_raise_po');
  expect(k(A, { status: 'audited' })).toBe('s_shipment');
  expect(k(A, { status: 'receipted', hasPo: true })).toBe('s_shipment');
  // The gift card desk.
  expect(k(G, { status: 'submitted', pending: 1 })).toBe('s_deciding');
  expect(k(G, { status: 'approved' })).toBe('s_list_open');
  expect(k(G, { status: 'approved', listClosed: true })).toBe('g_cards');
  expect(k(G, { status: 'funded', short: true, listClosed: true })).toBe('g_short');
  expect(k(G, { status: 'funded', short: true })).toBe('s_funded');
  expect(k(G, { status: 'funded', short: true, listClosed: true, pending: 1 })).toBe('s_funded');
  expect(k(G, { status: 'receipted', receiptUnread: true })).toBe('d_receipt_unread');
  // An auditor.
  expect(k(U, { status: 'receipted', heldByOther: true })).toBe('u_held');
  expect(k(U, { status: 'receipted', allDone: true })).toBe('u_audit');
  expect(k(U, { status: 'audited', allDone: true, goodsDone: true, hasPo: true })).toBe('u_close');
  expect(k(U, { status: 'audited', goodsDone: true, hasPo: true })).toBe('u_goods');
  expect(k(U, { status: 'audited', goodsDone: true, hasPo: true, goodsAudited: true })).toBe('u_waiting');
  expect(k(U, { status: 'audited', goodsDone: true })).toBe('u_waiting');
  expect(k(U, { status: 'funded' })).toBe('s_funded');
  // A request paid with the company card has no gift card audit: never `u_audit` / `u_waiting`.
  expect(k(U, { status: 'receipted', companyCard: true })).toBe('u_company_card');
  expect(k(U, { status: 'receipted', companyCard: true, hasPo: true, goodsDone: true })).toBe('u_goods');
  expect(k(U, { status: 'receipted', companyCard: true, allDone: true })).toBe('u_close');
  expect(k(U, { status: 'receipted', companyCard: true, heldByOther: true })).toBe('u_held');
  expect(k({ approve: true, audit: true }, { status: 'receipted', companyCard: true })).toBe('a_raise_po');
  // ...and its unread receipt comes first for everyone: no packing, no order, before the lines exist.
  expect(k(U, { status: 'receipted', companyCard: true, receiptUnread: true })).toBe('d_receipt_unread');
  expect(k(A, { status: 'receipted', companyCard: true, receiptUnread: true })).toBe('d_receipt_unread');
  expect(k(B, { status: 'receipted', companyCard: true, receiptUnread: true })).toBe('b_receipt_unread');
  // Somebody with two duties gets their own job first.
  expect(k({ approve: true, issue: true }, { status: 'funded', pending: 1, short: true, listClosed: true })).toBe('a_funded_decide');
  expect(k({ approve: true, audit: true }, { status: 'receipted' })).toBe('u_audit');
});

test('both guides: every key the screen can report is in THAT reader’s help object', () => {
  const flags = ['pending', 'listClosed', 'hasPo', 'unpacked', 'receiptUnread', 'short', 'companyCard', 'heldByOther', 'allDone', 'goodsDone', 'goodsAudited', 'error'];
  const statuses = ['draft', 'submitted', 'approved', 'denied', 'funded', 'receipted', 'audited', 'closed', 'cancelled', 'written_off'];
  for (const r of READERS) {
    const help = buyCartHelpFor(r);
    expect(help[buyCartFallback(r)], name(r)).toBeTruthy();
    for (const loaded of [false, true]) for (const status of statuses) for (let m = 0; m < 2 ** flags.length; m += 1) {
      const s = { ...r, loaded, loadError: m % 2 === 1, status };
      flags.forEach((f, i) => { s[f] = (m >> i) & 1; });
      const key = buyCartHelpKey(s);
      if (!help[key]) throw new Error(`${name(r)} on ${status}: “${key}” is not in this reader’s help object`);
    }
  }
  for (const r of [{ isBuyer: true }, { isBuyer: true, canAudit: true }, {}, { canAudit: true }]) {
    const help = buyCartsHelpFor(r);
    for (const loaded of [false, true]) for (const rows of [0, 3, BUY_CARTS_CAP]) for (const view of ['open', 'done', 'all', 'junk'])
      for (const filter of ['', 'submitted', 'receipted']) for (const m of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
        const key = buyCartsHelpKey({ ...r, loaded, rows, view, filter, buyer: !!(m & 1), sku: !!(m & 2), skuShort: !!(m & 4), picked: !!(m & 8) });
        if (!help[key]) throw new Error(`list ${JSON.stringify(r)}: “${key}” is not in this reader’s help object`);
      }
  }
});

test('both guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(BUY_CARTS_BUYER_HELP, buyCartsTourFor({ isBuyer: true }), 'list buyer');
  checkTexts(BUY_CARTS_STAFF_HELP, buyCartsTourFor({}), 'list staff');
  checkTexts(BUY_CARTS_AUDITOR_HELP, buyCartsTourFor({ canAudit: true }), 'list auditor');
  // The buyer, staff with no duty, and staff with every duty (that object holds every staff key;
  // a key's tour is the same for every staff reader who has the key).
  for (const r of [{ isBuyer: true }, {}, { approve: true, issue: true, audit: true }]) checkTexts(buyCartHelpFor(r), buyCartTourFor(r), name(r));
  for (const r of STAFF_READERS) for (const k of Object.keys(buyCartHelpFor(r))) expect(buyCartTourFor(r)(k).every(Boolean), `${name(r)} ${k}`).toBeTruthy();
  // The numbers the texts state are the code's own.
  expect(BUY_CARTS_CAP).toBe(100);
  expect(BUY_CARTS_STAFF_HELP.sku_short.why).toContain(`at least ${CART_SKU_SEARCH_MIN} letters or digits`);
  expect(BUY_CARTS_STAFF_HELP.capped.title).toContain(String(BUY_CARTS_CAP));
});

test('both guides: a reader can open only the texts of their own job', () => {
  // THE BUYER (a supplier account): no desk's button, no internal page, no cost, no privilege name.
  const staffWords = ['Take it', 'Release', 'Approve selected', 'Turn down', 'Approve all', 'Record card', 'Release to the buyer', 'Withdraw',
    'Record the audit', 'Financial audit', 'Sign off', 'Close / reconciled', 'Write off', 'Raise the purchase order', 'Change qty', 'Ask for $',
    'buy call', 'Buy call', 'Cost / unit', 'cost of a pair', 'What a pair costs', 'market sales', 'what we already hold', 'Funding…', 'Custody',
    'Open cases', 'Every buyer', 'buyer box', 'pile', 'Yours', 'To approve', 'To audit', 'approve_buying', 'issue_gift_cards', 'audit_buying',
    'privilege', '“Cancel”', 'Approve tip', 'proposed tip', 'profit', 'ROI', 'payout'];
  const buyerList = everything(BUY_CARTS_BUYER_HELP, buyCartsTourFor({ isBuyer: true }));
  const buyerOne = everything(BUY_CART_BUYER_HELP, buyCartTourFor({ isBuyer: true }));
  for (const w of staffWords) { expect(buyerList, `buyer list: ${w}`).not.toContain(w); expect(buyerOne, `buyer request: ${w}`).not.toContain(w); }
  expect(Object.keys(BUY_CART_BUYER_HELP).filter((x) => /^[sagud]_/.test(x))).toEqual([]);
  expect(buyCartsHelpFor({ isBuyer: true, canAudit: true })).toBe(BUY_CARTS_BUYER_HELP);
  expect(buyCartHelpFor({ isBuyer: true, approve: true, issue: true, audit: true })).toBe(BUY_CART_BUYER_HELP);

  // STAFF WITH NO BUYING DUTY: nothing that tells them to press a desk's button.
  const deskButtons = ['Approve selected', 'Turn down selected', 'Approve all', 'Turn down all', 'Record card', 'Release to the buyer', 'Withdraw',
    'Record the audit', 'Record it again', 'Sign off the shipment', 'Close / reconciled', 'Write off', 'Raise the purchase order', 'Change qty', 'Ask for', 'Approve tip'];
  const plain = everything(BUY_CART_STAFF_HELP, buyCartTourFor({}));
  for (const w of deskButtons) expect(plain, `staff: ${w}`).not.toContain(w);
  expect(everything(BUY_CARTS_STAFF_HELP, buyCartsTourFor({})), 'only an auditor reads about Take it').not.toContain('Press “Take it”');

  // EACH DESK: its own keys, and none of another desk's.
  const prefix = { approve: 'a_', issue: 'g_', audit: 'u_' };
  for (const r of STAFF_READERS) {
    const keys = Object.keys(buyCartHelpFor(r));
    for (const [duty, p] of Object.entries(prefix)) expect(keys.some((x) => x.startsWith(p)), `${name(r)} ${p}`).toBe(!!r[duty]);
    expect(keys.includes('d_receipt_unread'), name(r)).toBe(!!(r.approve || r.issue || r.audit));
    expect(keys.some((x) => x.startsWith('b_')), name(r)).toBe(false);
    const all = everything(buyCartHelpFor(r), buyCartTourFor(r));
    expect(all.includes('Approve selected'), `${name(r)}: Approve selected`).toBe(!!r.approve);
    expect(all.includes('Record card'), `${name(r)}: Record card`).toBe(!!r.issue);
    expect(all.includes('Record the audit'), `${name(r)}: Record the audit`).toBe(!!r.audit);
  }

  // NO GIFT CARD CODE, real or made up, anywhere: no run of digits, no row of dots.
  for (const r of READERS) {
    const all = everything(buyCartHelpFor(r), buyCartTourFor(r));
    expect(/\d{4,}/.test(all), `${name(r)}: digits`).toBe(false);
    expect(all.includes('••'), `${name(r)}: dots`).toBe(false);
    for (const w of ['PIN', 'card number', 'Card number']) expect(all, `${name(r)}: ${w}`).not.toContain(w);
  }
  for (const r of [{ isBuyer: true }, {}, { canAudit: true }]) {
    const all = everything(buyCartsHelpFor(r), buyCartsTourFor(r));
    for (const w of ['PIN', 'card number', 'Card number', '••']) expect(all, `list ${JSON.stringify(r)}: ${w}`).not.toContain(w);
  }
});

// ------------------------------------------------------------------ browser
const PEOPLE = {
  buyer: { uid: 990201, username: 'e2e_pg_buyer', name: 'E2E Guide Buyer', role: 'supplier', privileges: ['request_buying'] },
  plain: { uid: 990202, username: 'e2e_pg_plain', name: 'E2E Guide Plain', role: 'ph_team', privileges: [] },
  approver: { uid: 990203, username: 'e2e_pg_appr', name: 'E2E Guide Approver', role: 'warehouse', privileges: ['approve_buying'] },
  auditor: { uid: 990204, username: 'e2e_pg_aud', name: 'E2E Guide Auditor', role: 'warehouse', privileges: ['audit_buying'] },
};
// The stored user carries `privileges`, exactly as api/auth/login.js puts it there: the client
// reads that list to decide what to draw (see e2e/buy-cart.spec.js).
async function as(page, who) {
  const u = PEOPLE[who];
  const token = signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role });
  await page.addInitScript(([t, j]) => {
    sessionStorage.setItem('sb_session_token', t);
    sessionStorage.setItem('sb_user', j);
  }, [token, JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges })]);
}

const ROW = { id: 990301, cart_code: 'BC-E2E-1', status: 'submitted', buyer_name: 'E2E Guide Buyer', buyer_user_id: 990201, retailer: 'E2E Outlet',
  gc_merchant: 'nike', created_at: '2026-12-28T15:00:00Z', line_count: 2, pending_count: 2, approved_amount: 0, funding_target: 0, gc_total: 0, list_closed_at: null };
const LINE = { id: 990401, sku: 'E2E-GUIDE-001', name: 'E2E Guide Shoe', size: '9', qty: null, shelf_price: 50, status: 'pending', final_cost: 55 };
const CART = { ...ROW, lines: [LINE, { ...LINE, id: 990402, size: '10' }], checks: [], events: [], files: [], giftCards: [], cost_stack: {}, removedReceiptLines: [] };
const COUNTS = { carts_to_approve: 1, carts_to_fund: 0, carts_awaiting_receipt: 0, carts_to_audit: 2 };
// Every cart call is answered here; nothing reaches the local data.
async function stubCart(page, { list, get }) {
  await page.route('**/api/cart/**', (route) => {
    const url = route.request().url();
    if (url.includes('/api/cart/list')) return route.fulfill(list(url));
    if (url.includes('/api/cart/get')) return route.fulfill(get(url));
    if (url.includes('/api/cart/stock')) return route.fulfill(json({ ok: true, lines: [] }));
    if (url.includes('/api/cart/not-here')) return route.fulfill(json({ ok: true, shoes: [] }));
    return route.fulfill(json({ ok: true }));
  });
}

test('Buying requests list: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await as(page, 'plain');
  let fail = true;
  let rows = [ROW];
  await stubCart(page, {
    list: (url) => (fail ? json({ ok: false, error: 'Could not load buying requests.' }, 500)
      : json({ ok: true, carts: /status=approved/.test(url) ? [] : rows, counts: COUNTS, buyers: [] })),
    get: () => json({ ok: true, cart: CART }),
  });
  await page.goto('/ph/gift-card-buying');
  const fab = page.getByTestId('page-guide');
  // It used to say "Loading…" for ever under the red message.
  await expect(page.getByTestId('bc-load-failed')).toContainText('The list was not loaded: Could not load buying requests.');
  await expect(page.getByTestId('bc-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('bc-load-failed')).toHaveCount(0);
  await expect(page.locator('.bc-table-wrap .bc-row').first()).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // Somebody with no audit duty cannot open the "Take it" text.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Each box is the pile of one step.');
  await page.getByTestId('page-guide-all').click();
  await expect(page.locator('.rcn-help-list')).not.toContainText('waiting for an audit');
  await page.keyboard.press('Escape');

  // A pile, an empty pile, a search too short to be used, ticked requests.
  await page.locator('.bc-queue', { hasText: 'To audit' }).click();
  await expect(fab).toHaveAttribute('data-help', 'queue');
  await page.locator('.bc-queue', { hasText: 'Needs gift cards' }).click();
  await expect(page.getByTestId('bc-empty')).toHaveText('Nothing in that queue.');
  await expect(fab).toHaveAttribute('data-help', 'empty_queue');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.locator('.bc-sku-search').fill('DD');
  await expect(fab).toHaveAttribute('data-help', 'sku_short');
  await page.locator('.bc-sku-search').fill('');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByRole('button', { name: /^Select all/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'selected');
  await page.getByRole('button', { name: 'Select none' }).click();

  // A change of tab that fails does not leave the old tab's requests under the new tab's name.
  fail = true; rows = [];
  await page.getByRole('tab', { name: 'Finished' }).click();
  await expect(page.getByTestId('bc-load-failed')).toBeVisible();
  await expect(page.locator('.bc-table-wrap .bc-row, .bc-list-cards .bc-card')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('bc-empty')).toHaveText('No finished requests yet.');
  await expect(fab).toHaveAttribute('data-help', 'empty_done');
});

test('Buying requests list: an auditor gets the "Take it" text on the To audit pile, a buyer gets none of the desks’ texts', async ({ page, browser }) => {
  page.on('pageerror', (err) => { throw err; });
  await as(page, 'auditor');
  await stubCart(page, { list: () => json({ ok: true, carts: [{ ...ROW, status: 'receipted' }], counts: COUNTS, buyers: [] }), get: () => json({ ok: true, cart: CART }) });
  await page.goto('/buy-carts');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.locator('.bc-queue', { hasText: 'To audit' }).click();
  await expect(fab).toHaveAttribute('data-help', 'queue_audit');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This puts an audit under your name.');

  const ctx = await browser.newContext();
  const buyerPage = await ctx.newPage();
  buyerPage.on('pageerror', (err) => { throw err; });
  await as(buyerPage, 'buyer');
  await stubCart(buyerPage, { list: () => json({ ok: true, carts: [ROW], counts: null, buyers: null }), get: () => json({ ok: true, cart: CART }) });
  await buyerPage.goto('/buying');
  const bfab = buyerPage.getByTestId('page-guide');
  await expect(bfab).toHaveAttribute('data-help', 'ready');
  await bfab.click();
  await expect(buyerPage.getByTestId('page-guide-tour')).toContainText('One line is one buying request.');
  await buyerPage.getByTestId('page-guide-all').click();
  const sheet = buyerPage.locator('.rcn-help-list');
  await expect(sheet).toContainText('These are your open requests.');
  for (const w of ['pile', 'Take it', 'one buyer', 'waiting for an audit']) await expect(sheet).not.toContainText(w);
  await ctx.close();
});

test('One buying request: a request that fails to load can be read again, and each reader gets their own text', async ({ page, browser }) => {
  test.setTimeout(90_000);   // three readers, three browser contexts
  page.on('pageerror', (err) => { throw err; });
  await as(page, 'approver');
  let fail = true;
  let cart = CART;
  await stubCart(page, {
    list: () => json({ ok: true, carts: [ROW], counts: COUNTS, buyers: [] }),
    get: () => (fail ? json({ ok: false, error: 'That buying request does not exist.' }, 404) : json({ ok: true, cart })),
  });
  await page.goto('/buy-carts?request=990301');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('bc1-load-failed')).toContainText('The request was not loaded: That buying request does not exist.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.bc-lines')).toBeVisible();
  // An approver, two pairs waiting: their own job.
  await expect(fab).toHaveAttribute('data-help', 'a_decide');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These are the pairs the buyer asked about.');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.locator('.rcn-help-list');
  await expect(sheet).toContainText('The receipt is in, and no purchase order exists yet.');
  // Not the gift card desk, not an auditor, not a buyer.
  for (const w of ['waiting for its gift cards', 'needs its financial audit', 'Add the pairs you found']) await expect(sheet).not.toContainText(w);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);

  // Somebody with no buying duty reads the same request: who it is waiting for, no button of a desk.
  const ctx = await browser.newContext();
  const plain = await ctx.newPage();
  plain.on('pageerror', (err) => { throw err; });
  await as(plain, 'plain');
  await stubCart(plain, { list: () => json({ ok: true, carts: [ROW], counts: COUNTS, buyers: [] }), get: () => json({ ok: true, cart }) });
  await plain.goto('/ph/gift-card-buying?request=990301');
  const pfab = plain.getByTestId('page-guide');
  await expect(pfab).toHaveAttribute('data-help', 's_deciding');
  await pfab.click();
  await plain.getByTestId('page-guide-all').click();
  for (const w of ['Approve selected', 'Record card', 'Record the audit', 'Add the pairs you found']) await expect(plain.locator('.rcn-help-list')).not.toContainText(w);
  await ctx.close();

  // The buyer, on the same request once the money is released: buy, then the receipt.
  cart = { ...CART, status: 'funded', pending_count: 0, list_closed_at: '2026-12-28T16:00:00Z', gc_total: 108.25, funding_target: 108.25, approved_amount: 100,
    lines: CART.lines.map((l) => ({ ...l, status: 'approved', qty: 1, final_cost: undefined })) };
  const ctx2 = await browser.newContext();
  const buyer = await ctx2.newPage();
  buyer.on('pageerror', (err) => { throw err; });
  await as(buyer, 'buyer');
  await stubCart(buyer, { list: () => json({ ok: true, carts: [ROW], counts: null, buyers: null }), get: () => json({ ok: true, cart }) });
  await buyer.goto('/buying?request=990301');
  const bfab = buyer.getByTestId('page-guide');
  await expect(bfab).toHaveAttribute('data-help', 'b_funded');
  await bfab.click();
  await expect(buyer.getByTestId('page-guide-tour')).toContainText('These are the gift cards of this request.');
  await buyer.getByTestId('page-guide-all').click();
  const bsheet = buyer.locator('.rcn-help-list');
  await expect(bsheet).toContainText('Some pairs on the receipt are not in a box yet.');
  for (const w of ['waiting for your decision', 'Record card', 'financial audit', 'waiting for an approver']) await expect(bsheet).not.toContainText(w);
  await ctx2.close();
});
