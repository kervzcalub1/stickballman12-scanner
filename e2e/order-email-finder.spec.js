// Order Email Finder (docs/context/order-email-finder.md): an order number, typed or scanned, →
// the emails that carry it and what the receipt reader finds in each.
// No real mailbox is contacted: the search is a stand-in, and the page test answers the API itself.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loginAs } from './helpers/auth.js';
import { cleanScan, searchTerms, markTerm } from '../src/lib/orderEmailFinder.js';
import { findOrderEmails } from '../api/mail/order-find.js';

const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const ADMIN = auth({ uid: 990401, username: 'e2e_oef_admin', name: 'E2E OEF Admin', role: 'admin' });
const WH = auth({ uid: 990402, username: 'e2e_oef_wh', name: 'E2E OEF WH', role: 'warehouse' });
const PH = auth({ uid: 990403, username: 'e2e_oef_ph', name: 'E2E OEF PH', role: 'ph_team', privileges: ['connect_integrations'] });

test.describe('what is searched for', () => {
  test('a scan is cleaned of scanner control characters and outer spaces', () => {
    expect(cleanScan('  T09000000CY7BE8\r\n')).toBe('T09000000CY7BE8');
    expect(cleanScan('\u001dABC 123')).toBe('ABC 123');
    expect(cleanScan(null)).toBe('');
  });
  test('the whole text first, then a Nike order number found inside it', () => {
    expect(searchTerms('T09000000CY7BE8')).toEqual(['T09000000CY7BE8']);
    expect(searchTerms('t09000000cy7be8')).toEqual(['t09000000cy7be8']);
    expect(searchTerms('0042T09000000CY7BE8991')).toEqual(['0042T09000000CY7BE8991', 'T09000000CY7BE8']);
    expect(searchTerms('1234567890')).toEqual(['1234567890']);
    expect(searchTerms('ab')).toEqual([]);
  });
  test('the term is marked wherever it appears, whatever the case', () => {
    expect(markTerm('Order t123 and T123.', 'T123')).toEqual([
      { text: 'Order ', hit: false }, { text: 't123', hit: true }, { text: ' and ', hit: false }, { text: 'T123', hit: true }, { text: '.', hit: false },
    ]);
    expect(markTerm('nothing here', 'T123')).toEqual([{ text: 'nothing here', hit: false }]);
    expect(markTerm('', 'T123')).toEqual([{ text: '', hit: false }]);
  });
});

test.describe('the search', () => {
  const email = (uid, subject, date) => ({ account: 1, provider: 'gmail', mailbox: 'box@example.com', folder: '[Gmail]/All Mail', uid, subject, from: 'Store <s@example.com>', date, text: subject });
  const parse = async (e) => {
    if (/receipt/i.test(e.subject)) return { post: true, parsed: { store: 'Nike', order_number: e.subject.split(' ').pop(), totals: { total: '212.50' }, items: [{ qty: 2 }, { qty: 1 }] } };
    return { post: false, skip: 'not_a_receipt' };
  };

  test('lists every email, the receipt for this order first, with what the reader found', async () => {
    const asked = [];
    const out = await findOrderEmails('T09000000CY7BE8', { io: {
      search: async (term, opts) => { asked.push([term, opts]); return { emails: [
        email(1, 'Your receipt T09000000CY7BE8', '2026-12-01T10:00:00.000Z'),
        email(2, 'Your order has shipped', '2026-12-02T10:00:00.000Z'),
        email(3, 'Your receipt T09000000XXXXXX', '2026-12-03T10:00:00.000Z'),
      ], errors: [] }; },
      parse,
    } });
    expect(asked).toEqual([['T09000000CY7BE8', { bodies: true, perFolder: 10 }]]);
    expect(out.searched).toBe('T09000000CY7BE8');
    expect(out.tried).toEqual([{ term: 'T09000000CY7BE8', found: 3 }]);
    expect(out.emails.map((m) => m.uid)).toEqual([1, 3, 2]);
    expect(out.emails[0]).toMatchObject({ receipt: true, hasTerm: true, store: 'Nike', orderNumber: 'T09000000CY7BE8', pairs: 3, total: 212.5 });
    expect(out.emails[1]).toMatchObject({ receipt: true, hasTerm: false });
    expect(out.emails[2]).toMatchObject({ receipt: false, hasTerm: false });
    expect(out.emails[2].why).toMatch(/shipping notice/);
    expect(out.emails[0].text).toBeUndefined();            // the list carries no email text
  });

  test('a barcode that holds more than the order number: the number inside is tried second', async () => {
    const out = await findOrderEmails('0042T09000000CY7BE8991', { io: {
      search: async (term) => ({ emails: term === 'T09000000CY7BE8' ? [email(1, 'Your receipt T09000000CY7BE8', '2026-12-01T10:00:00.000Z')] : [], errors: [] }),
      parse,
    } });
    expect(out.tried).toEqual([{ term: '0042T09000000CY7BE8991', found: 0 }, { term: 'T09000000CY7BE8', found: 1 }]);
    expect(out.searched).toBe('T09000000CY7BE8');
    expect(out.emails[0].hasTerm).toBe(true);
  });

  test('nothing found, a mailbox that failed, and a parser that throws', async () => {
    const none = await findOrderEmails('NOPE123', { io: { search: async () => ({ emails: [], errors: [{ mailbox: 'y@example.com', error: 'login refused' }] }), parse } });
    expect(none).toMatchObject({ searched: 'NOPE123', emails: [], errors: [{ mailbox: 'y@example.com', error: 'login refused' }] });
    const bad = await findOrderEmails('ABC123', { io: { search: async () => ({ emails: [email(9, 'x', '')], errors: [] }), parse: async () => { throw new Error('boom'); } } });
    expect(bad.emails[0]).toMatchObject({ receipt: false });
    expect(bad.emails[0].why).toMatch(/could not read it/);
  });
});

test.describe('the endpoint', () => {
  test('admins only', async ({ request }) => {
    expect((await request.get('/api/mail/order-find?q=T09000000CY7BE8')).status()).toBe(401);
    expect((await request.get('/api/mail/order-find?q=T09000000CY7BE8', { headers: WH })).status()).toBe(403);
    expect((await request.get('/api/mail/order-find?q=T09000000CY7BE8', { headers: PH })).status()).toBe(403);
    expect((await request.post('/api/mail/order-find', { headers: ADMIN, data: {} })).status()).toBe(405);
    expect((await request.get('/api/mail/order-find?q=ab', { headers: ADMIN })).status()).toBe(400);
  });
});

test.describe('the page', () => {
  const answer = {
    ok: true, on: true, searched: 'T09000000CY7BE8',
    tried: [{ term: '0042T09000000CY7BE8991', found: 0 }, { term: 'T09000000CY7BE8', found: 2 }],
    errors: [],
    emails: [
      { account: 1, mailbox: 'box@example.com', folder: '[Gmail]/All Mail', uid: 1, subject: 'Your Nike receipt', from: 'Nike <n@example.com>', date: '2026-12-09T03:30:00.000Z', receipt: true, hasTerm: true, store: 'Nike', orderNumber: 'T09000000CY7BE8', pairs: 3, total: 212.5 },
      { account: 1, mailbox: 'box@example.com', folder: '[Gmail]/All Mail', uid: 2, subject: 'Your order has shipped', from: 'Nike <n@example.com>', date: '2026-12-09T05:00:00.000Z', receipt: false, hasTerm: false, why: 'A shipping notice, an advert, or something else with no order lines' },
    ],
  };

  test('a scan typed into the box searches, shows each email, and survives a refresh', async ({ page }) => {
    let asked = '';
    await page.route('**/api/mail/order-find**', (r) => { asked = new URL(r.request().url()).searchParams.get('q'); return r.fulfill({ json: answer }); });
    await page.route('**/api/mail/search**', (r) => r.fulfill({ json: { ok: true, email: { subject: 'Your Nike receipt', text: 'Order T09000000CY7BE8 — thank you' } } }));
    await loginAs(page, 'admin');
    await page.goto('/order-email-finder');
    const box = page.getByLabel('Order number');
    await expect(box).toBeFocused();
    await box.fill('0042T09000000CY7BE8991');
    await box.press('Enter');                                 // what a handheld scanner does
    expect(asked).toBe('0042T09000000CY7BE8991');
    await expect(page.getByText('2 emails found')).toBeVisible();
    await expect(page.getByText('Then searched for the order number inside it,')).toBeVisible();
    await expect(page.getByText('Receipt for this order')).toBeVisible();
    await expect(page.getByText('Total $212.50')).toBeVisible();
    await expect(page.getByText('12/08, 10:30 PM EST')).toBeVisible();      // EST, not the viewer's clock
    await page.getByRole('button', { name: /Your Nike receipt/ }).click();
    await expect(page.locator('.oef-text mark')).toHaveText('T09000000CY7BE8');
    await expect(page).toHaveURL(/q=0042T09000000CY7BE8991/);
    await page.reload();
    await expect(page.getByText('2 emails found')).toBeVisible();
  });

  test('no mailbox connected says where to connect one', async ({ page }) => {
    await page.route('**/api/mail/order-find**', (r) => r.fulfill({ json: { ok: true, on: false, searched: null, tried: [], emails: [], errors: [] } }));
    await loginAs(page, 'admin');
    await page.goto('/order-email-finder?q=T09000000CY7BE8');
    await expect(page.getByText('No mailbox is being read by this server right now.')).toBeVisible();
  });

  test('a warehouse account is sent home', async ({ page }) => {
    await loginAs(page, 'warehouse');
    await page.goto('/order-email-finder');
    await expect(page.getByLabel('Order number')).toHaveCount(0);
  });
});
