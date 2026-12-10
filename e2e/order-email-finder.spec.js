// Order Email Finder (docs/context/order-email-finder.md): an order number, typed or scanned, →
// the emails that carry it and what the receipt reader finds in each.
// No real mailbox is contacted: the search is a stand-in, and the page test answers the API itself.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loginAs } from './helpers/auth.js';
import { estToday } from '../src/lib/format.js';
import { cleanScan, searchTerms, markTerm, estMidnight, estDayWindow } from '../src/lib/orderEmailFinder.js';
import { findOrderEmails } from '../api/mail/order-find.js';
import { htmlToText } from '../src/lib/htmlText.js';
import { readable } from '../api/mail/search.js';
import jpeg from 'jpeg-js';
import { readBarcodeJpeg, describeAttachments } from '../api/_lib/mail-barcode.js';
import { barcodeVsOrder } from '../api/mail/order-find.js';
import { emailFromSource } from '../api/_lib/mail-fetch.js';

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
    expect(searchTerms('99T0Y000000E9C7PB')).toEqual(['99T0Y000000E9C7PB', 'T0Y000000E9C7PB']);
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

test.describe('an email sent as HTML only', () => {
  const html = '<html><head><style>td{color:red}</style><title>x</title></head><body><!-- hi --><table><tr><td><b>Order # T0Y000000E9C7PB</b></td></tr>'
    + '<tr><td>NIKE METCON 8</td><td>$79.97T</td></tr><tr><td>Final&nbsp;Price</td><td>&#36;47.98T &amp; tax</td></tr></table><p>Thanks<br>Nike</p><script>x()</script></body></html>';
  test('its text is made from the HTML: rows are lines, tags and styling are gone', () => {
    expect(htmlToText(html)).toBe('Order # T0Y000000E9C7PB\n\nNIKE METCON 8 $79.97T\n\nFinal Price $47.98T & tax\n\nThanks\nNike');
    expect(htmlToText('')).toBe('');
    expect(htmlToText(null)).toBe('');
  });
  test('a plain-text part is used as it is; without one the HTML is read', () => {
    expect(readable({ text: 'plain', html })).toBe('plain');
    expect(readable({ text: '  ', html })).toContain('Order # T0Y000000E9C7PB');
    expect(readable({})).toBe('');
  });
});

// A Code 39 barcode as a JPEG, the way a store attaches one (wide = 3 × narrow, quiet zone each side).
const C39 = { 0: '000110100', 1: '100100001', 2: '001100001', 3: '101100000', 4: '000110001', 5: '100110000', 6: '001110000', 7: '000100101', 8: '100100100', 9: '001100100', T: '000010110', '*': '010010100' };
function code39Jpeg(text, { unit = 2, height = 60 } = {}) {
  const cols = [];
  const run = (n, dark) => { for (let i = 0; i < n * unit; i++) cols.push(dark); };
  run(12, false);
  for (const ch of `*${text}*`) { [...C39[ch]].forEach((w, i) => run(w === '1' ? 3 : 1, i % 2 === 0)); run(1, false); }
  run(12, false);
  const width = cols.length;
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 8; y < height - 8; y++) for (let x = 0; x < width; x++) if (cols[x]) { const i = (y * width + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; }
  return jpeg.encode({ data, width, height }, 85).data;
}

test.describe('the barcode in the email', () => {
  const img = code39Jpeg('T0123456789');
  test('a JPEG barcode is read; a file that is no image, or holds no barcode, is not', () => {
    expect(readBarcodeJpeg(img)).toEqual({ text: 'T0123456789', format: 'CODE_39' });
    expect(readBarcodeJpeg(Buffer.from('not an image'))).toBeNull();
    expect(readBarcodeJpeg(jpeg.encode({ data: Buffer.alloc(40 * 40 * 4, 255), width: 40, height: 40 }, 80).data)).toBeNull();
  });
  test('every attachment is listed without its bytes; only JPEGs are tried', () => {
    const out = describeAttachments([
      { name: 'map.png', type: 'image/png', size: 900, content: Buffer.from('x') },
      { name: 'BarCode.jpg', type: 'image/jpeg', size: img.length, content: img },
    ]);
    expect(out.attachments).toEqual([{ name: 'map.png', type: 'image/png', size: 900 }, { name: 'BarCode.jpg', type: 'image/jpeg', size: img.length }]);
    expect(out.barcodes).toEqual([{ name: 'BarCode.jpg', text: 'T0123456789', format: 'CODE_39' }]);
    expect(describeAttachments(undefined)).toEqual({ attachments: [], barcodes: [] });
  });
  test('the barcode against the order number', () => {
    expect(barcodeVsOrder('t0y000000e9c7pb', 'T0Y000000E9C7PB')).toBe('same');
    expect(barcodeVsOrder('99T0Y000000E9C7PB1', 'T0Y000000E9C7PB')).toBe('inside');
    expect(barcodeVsOrder('4410023991', 'T0Y000000E9C7PB')).toBe('different');
  });
  test('a raw email hands over its attachments only when asked', async () => {
    const raw = Buffer.from([
      'Message-ID: <oef-1@example.com>', 'From: Store <s@example.com>', 'To: b@example.com', 'Subject: Your receipt', 'Date: Tue, 08 Dec 2026 15:00:00 +0000',
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '',
      '--B', 'Content-Type: text/html', '', '<p>Order # T0123456789</p>',
      '--B', 'Content-Type: image/jpeg; name="BarCode.jpg"', 'Content-Disposition: attachment; filename="BarCode.jpg"', 'Content-Transfer-Encoding: base64', '',
      img.toString('base64').replace(/(.{76})/g, '$1\r\n'), '--B--', '',
    ].join('\r\n'));
    expect((await emailFromSource(raw, { mailbox: 'm', folder: 'f' })).attachments).toBeUndefined();
    const e = await emailFromSource(raw, { mailbox: 'm', folder: 'f', attachments: true });
    expect(e.attachments.map((a) => [a.name, a.type])).toEqual([['BarCode.jpg', 'image/jpeg']]);
    expect(describeAttachments(e.attachments).barcodes[0].text).toBe('T0123456789');
  });
  test('the search row carries the barcode and says how it compares; the parser is not handed the files', async () => {
    let handed = null;
    const out = await findOrderEmails('T0123456789', { io: {
      search: async () => ({ emails: [{ account: 1, mailbox: 'm', folder: 'f', uid: 5, subject: 'Your receipt', from: 's', date: '', attachments: [{ name: 'BarCode.jpg', type: 'image/jpeg', size: img.length, content: img }] }], errors: [] }),
      parse: async (e) => { handed = e; return { post: true, parsed: { store: 'Nike', order_number: 'T0123456789', totals: {}, items: [] } }; },
    } });
    expect(handed.attachments).toBeUndefined();
    expect(out.emails[0]).toMatchObject({ barcodes: [{ name: 'BarCode.jpg', text: 'T0123456789', format: 'CODE_39' }], barcodeVsOrder: 'same', attachments: [{ name: 'BarCode.jpg', type: 'image/jpeg', size: img.length }] });
    expect(JSON.stringify(out)).not.toContain('"content"');
  });
});

test.describe('date filter', () => {
  test('EST days become exact moments, in winter and in summer', () => {
    expect(estMidnight('2026-12-09').toISOString()).toBe('2026-12-09T05:00:00.000Z');
    expect(estMidnight('2026-07-04').toISOString()).toBe('2026-07-04T04:00:00.000Z');
    expect(estMidnight('nope')).toBeNull();
    const w = estDayWindow('2026-12-09', '2026-12-09');
    expect([w.since.toISOString(), w.before.toISOString()]).toEqual(['2026-12-09T05:00:00.000Z', '2026-12-10T05:00:00.000Z']);
    expect(estDayWindow('2026-12-31', '2026-12-01')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });      // swapped
    expect(estDayWindow('', '2026-12-31').since).toBeNull();
    expect(estDayWindow('', '2026-12-31').before.toISOString()).toBe('2027-01-01T05:00:00.000Z');
    expect(estDayWindow('x', '')).toMatchObject({ since: null, before: null, from: '', to: '' });
  });
  test('the search is asked for the window and keeps only emails inside it, to the minute', async () => {
    let opts = null;
    const mk = (uid, date) => ({ account: 1, mailbox: 'm', folder: 'f', uid, subject: 'x', from: 's', date });
    const out = await findOrderEmails('T0123456789', { from: '2026-12-09', to: '2026-12-09', io: {
      search: async (_t, o) => { opts = o; return { emails: [mk(1, '2026-12-09T04:59:00.000Z'), mk(2, '2026-12-09T05:00:00.000Z'), mk(3, '2026-12-10T04:59:59.000Z'), mk(4, '2026-12-10T05:00:00.000Z'), mk(5, '')], errors: [] }; },
      parse: async () => ({ post: false, skip: 'not_a_receipt' }),
    } });
    expect(opts.since.toISOString()).toBe('2026-12-09T05:00:00.000Z');
    expect(opts.before.toISOString()).toBe('2026-12-10T05:00:00.000Z');
    expect(out.emails.map((m) => m.uid).sort()).toEqual([2, 3]);
    expect(out).toMatchObject({ from: '2026-12-09', to: '2026-12-09', tried: [{ term: 'T0123456789', found: 2 }] });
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
    expect(asked).toEqual([['T09000000CY7BE8', { bodies: true, attachments: true, perFolder: 10 }]]);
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
      { account: 1, mailbox: 'box@example.com', folder: '[Gmail]/All Mail', uid: 1, subject: 'Your Nike receipt', from: 'Nike <n@example.com>', date: '2026-12-09T03:30:00.000Z', receipt: true, hasTerm: true, store: 'Nike', orderNumber: 'T09000000CY7BE8', pairs: 3, total: 212.5, attachments: [{ name: 'BarCode.jpg', type: 'image/jpeg', size: 2662 }], barcodes: [{ name: 'BarCode.jpg', text: 'T09000000CY7BE8', format: 'CODE_128' }], barcodeVsOrder: 'same' },
      { account: 1, mailbox: 'box@example.com', folder: '[Gmail]/All Mail', uid: 2, subject: 'Your order has shipped', from: 'Nike <n@example.com>', date: '2026-12-09T05:00:00.000Z', receipt: false, hasTerm: false, why: 'A shipping notice, an advert, or something else with no order lines' },
    ],
  };

  test('a scan typed into the box searches, shows each email, and survives a refresh', async ({ page }) => {
    let asked = '';
    let askedFrom = null;
    await page.route('**/api/mail/order-find**', (r) => { const sp = new URL(r.request().url()).searchParams; asked = sp.get('q'); askedFrom = sp.get('from'); return r.fulfill({ json: answer }); });
    await page.route('**/api/mail/search**', (r) => r.fulfill({ json: { ok: true, email: { subject: 'Your Nike receipt', text: 'Order T09000000CY7BE8 — thank you' } } }));
    await loginAs(page, 'admin');
    await page.goto('/order-email-finder');
    const box = page.getByLabel('Order number');
    await expect(box).toBeFocused();
    await box.fill('0042T09000000CY7BE8991');
    await box.press('Enter');                                 // what a handheld scanner does
    expect(asked).toBe('0042T09000000CY7BE8991');
    expect(askedFrom).toBe(estToday());                      // the dates start on today (EST)
    await expect(page.getByLabel('From date')).toHaveValue(estToday());
    await expect(page.getByLabel('To date')).toHaveValue(estToday());
    await expect(page.getByText('2 emails found')).toBeVisible();
    await expect(page.getByText('Then searched for the order number inside it,')).toBeVisible();
    await expect(page.getByText('Receipt for this order')).toBeVisible();
    await expect(page.getByText('Total $212.50')).toBeVisible();
    await expect(page.locator('.oef-barcode')).toHaveText('The barcode in this email (BarCode.jpg, CODE 128) says: T09000000CY7BE8 · the same as the order number');
    await expect(page.getByText('Attachments: BarCode.jpg (2.6 KB)')).toBeVisible();
    await expect(page.getByText('12/08, 10:30 PM EST')).toBeVisible();      // EST, not the viewer's clock
    await page.getByRole('button', { name: /Your Nike receipt/ }).click();
    await expect(page.locator('.oef-text mark')).toHaveText('T09000000CY7BE8');
    await expect(page).toHaveURL(/q=0042T09000000CY7BE8991/);
    await page.reload();
    await expect(page.getByText('2 emails found')).toBeVisible();
    // A date narrows it: the search runs again with the day, and the day survives a refresh too.
    await page.getByLabel('From date').fill('2026-12-08');
    await expect.poll(() => askedFrom).toBe('2026-12-08');
    await expect(page).toHaveURL(/from=2026-12-08/);
    await page.getByRole('button', { name: 'Any date' }).click();
    await expect.poll(() => askedFrom).toBe(null);
    await page.reload();                                      // "Any date" survives a refresh
    await expect(page.getByText('2 emails found')).toBeVisible();
    expect(askedFrom).toBe(null);
    await expect(page.getByLabel('From date')).toHaveValue('');
    await page.getByRole('button', { name: 'Today' }).click();
    await expect.poll(() => askedFrom).toBe(estToday());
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
