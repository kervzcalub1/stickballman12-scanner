// Mailboxes read by our own server, without Make (docs/context/mailboxes.md).
// No real mailbox is ever contacted from here: the IMAP client is a stand-in, and the one row
// this suite puts in mail_accounts is PAUSED, so it never switches direct reading on for anybody
// else using the same database.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import {
  describeFolders, defaultFolders, joinOrderEmails, orderEmails, lookupReceipt, checkFolder, mailErrorText, searchMail,
} from '../api/_lib/mailboxes.js';
import { splitOrderEmails } from '../api/_lib/online-order-shipments.js';
import { rawMessageKey } from '../api/_lib/receipt-ingest.js';

const bearer = (role, extra = {}) => ({ Authorization: `Bearer ${signToken({ uid: `mbx-${role}`, username: `mbx_${role}`, name: `MBX ${role}`, role, ...extra })}` });
const stamp = Date.now().toString(36);
const BOX = `e2e-mbx-${stamp}@example.com`;
let db;

test.beforeAll(async () => {
  if (!process.env.DATABASE_URL) return;
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
});
test.afterAll(async () => {
  if (!db) return;
  await db.query(`DELETE FROM mail_accounts WHERE mailbox LIKE 'e2e-mbx-%'`);
  await db.end();
});

const raw = ({ id, subject = 'Your order', date = 'Tue, 08 Dec 2026 15:00:00 +0000', body = 'Hello' }) => Buffer.from(
  `Message-ID: <${id}>\r\nFrom: Store <store@example.com>\r\nTo: buyer@example.com\r\nSubject: ${subject}\r\nDate: ${date}\r\nContent-Type: text/plain\r\n\r\n${body}\r\n`);

// A stand-in for the IMAP client: one folder with the given messages ({ uid, id, size?, body? }).
function fakeClient(messages, { uidValidity = 7 } = {}) {
  const calls = { bodies: [], searches: [] };
  return {
    calls, usable: true,
    mailbox: { uidValidity: BigInt(uidValidity), uidNext: Math.max(0, ...messages.map((m) => m.uid)) + 1 },
    getMailboxLock: async () => ({ release() {} }),
    search: async (q) => {
      calls.searches.push(q);
      if (q.uid) { const from = Number(String(q.uid).split(':')[0]); const hit = messages.filter((m) => m.uid >= from).map((m) => m.uid); return hit.length ? hit : [messages.at(-1).uid]; }
      if (q.text || q.gmraw) { const t = (q.text || q.gmraw).replace(/"/g, ''); return messages.filter((m) => (m.body || '').includes(t)).map((m) => m.uid); }
      return messages.map((m) => m.uid);
    },
    fetchOne: async (uid, query) => {
      const m = messages.find((x) => x.uid === Number(uid));
      if (!m) return null;
      if (query.source) { calls.bodies.push(m.uid); return { source: raw(m), internalDate: new Date('2026-12-08T15:00:00Z'), size: m.size || 500 }; }
      return { envelope: { messageId: `<${m.id}>`, date: new Date('2026-12-08T15:00:00Z'), subject: m.subject || 'Your order', from: [{ address: 'store@example.com', name: 'Store' }] }, size: m.size || 500, internalDate: new Date('2026-12-08T15:00:00Z') };
    },
  };
}
// The database, in memory.
function fakeIo({ position = null, filed = [] } = {}) {
  const s = { position, queued: [], counts: [], recounts: [], kicks: 0 };
  return {
    s,
    io: {
      position: async () => s.position,
      setPosition: async (p) => { s.position = { uidvalidity: p.uidvalidity, lastUid: Math.max(p.lastUid, s.position?.uidvalidity === p.uidvalidity ? s.position.lastUid : 0) }; },
      filed: async (key) => (filed.includes(key) ? 1 : null),
      queue: async (q) => { if (s.queued.some((x) => x.messageKey === q.messageKey)) return false; s.queued.push(q); return true; },
      count: async (c) => { s.counts.push(c.outcome); },
      recount: async (c) => { s.recounts.push(c.to); },
      depth: async () => 0,
      kick: () => { s.kicks += 1; },
    },
  };
}
const ACCOUNT = { id: 1, provider: 'yahoo', mailbox: 'box@yahoo.com' };
const FOLDER = { path: 'Inbox', name: 'Inbox' };
const ctx = (io) => ({ since: null, runAt: '2026-12-08T16:00:00.000Z', firstSince: new Date('2026-12-05T00:00:00Z'), progress: { read: 0, folders: {} }, io });

test.describe('the folders of a mailbox', () => {
  const set = (...f) => new Set(f);
  test('Gmail’s own folders keep the spelling receipts are keyed under, whatever the account’s language', () => {
    const list = [
      { path: 'INBOX', flags: set() }, { path: '[Google Mail]', flags: set('\\Noselect') },
      { path: '[Google Mail]/Alle Nachrichten', specialUse: '\\All', flags: set() }, { path: '[Google Mail]/Spam', specialUse: '\\Junk', flags: set() },
    ];
    const folders = describeFolders(list, 'gmail');
    expect(folders.map((f) => f.path)).not.toContain('[Google Mail]');
    expect(defaultFolders(folders, 'gmail')).toEqual([
      { path: '[Google Mail]/Alle Nachrichten', name: '[Gmail]/All Mail' }, { path: '[Google Mail]/Spam', name: '[Gmail]/Spam' },
    ]);
  });
  test('Yahoo: the folders Make read, in Make’s spelling; unknown ones are offered but not ticked', () => {
    const folders = describeFolders([{ path: 'INBOX', flags: set() }, { path: 'Bulk', specialUse: '\\Junk', flags: set() }, { path: 'Footlocker', flags: set() }, { path: 'Holiday photos', flags: set() }], 'yahoo');
    expect(folders.find((f) => f.path === 'INBOX').name).toBe('Inbox');
    expect(defaultFolders(folders, 'yahoo').map((f) => f.name)).toEqual(['Inbox', 'Bulk', 'Footlocker']);
  });
});

test.describe('Check mailboxes, read by us', () => {
  test('a folder with a position: only what came after it, each stored once, the position moves', async () => {
    const client = fakeClient([{ uid: 5, id: 'a@x' }, { uid: 6, id: 'b@x' }, { uid: 7, id: 'c@x' }]);
    const { s, io } = fakeIo({ position: { uidvalidity: 7, lastUid: 5 } });
    await checkFolder(client, ACCOUNT, FOLDER, ctx(io));
    expect(client.calls.bodies).toEqual([6, 7]);
    expect(s.queued.map((q) => q.messageKey)).toEqual(['box@yahoo.com|Inbox|b@x', 'box@yahoo.com|Inbox|c@x']);
    expect(s.queued[0].email).toMatchObject({ mailbox: 'box@yahoo.com', folder: 'Inbox', subject: 'Your order', message_id: '<b@x>' });
    expect(s.queued[0].runAt).toBe('2026-12-08T16:00:00.000Z');
    expect(s.position.lastUid).toBe(7);
    expect(s.kicks).toBe(2);
  });
  test('nothing new: "N:*" answers with the newest message, which is not read again', async () => {
    const client = fakeClient([{ uid: 5, id: 'a@x' }]);
    const { s, io } = fakeIo({ position: { uidvalidity: 7, lastUid: 5 } });
    await checkFolder(client, ACCOUNT, FOLDER, ctx(io));
    expect(client.calls.bodies).toEqual([]);
    expect(s.queued).toEqual([]);
  });
  test('an email already filed is not downloaded; one over 4 MB is skipped', async () => {
    const client = fakeClient([{ uid: 1, id: 'old@x' }, { uid: 2, id: 'huge@x', size: 5 * 1024 * 1024 }, { uid: 3, id: 'new@x' }]);
    const { s, io } = fakeIo({ filed: [rawMessageKey({ mailbox: 'box@yahoo.com', folder: 'Inbox', message_id: '<old@x>' })] });
    await checkFolder(client, ACCOUNT, FOLDER, ctx(io));
    expect(client.calls.bodies).toEqual([3]);
    expect(s.counts).toEqual(['duplicate', 'skipped:too_big', 'queued']);
    expect(client.calls.searches[0]).toHaveProperty('since');   // first time in this folder: by date
  });
  test('a rebuilt folder (new uidvalidity) starts over from the date, not from the old number', async () => {
    const client = fakeClient([{ uid: 1, id: 'a@x' }], { uidValidity: 99 });
    const { s, io } = fakeIo({ position: { uidvalidity: 7, lastUid: 500 } });
    await checkFolder(client, ACCOUNT, FOLDER, ctx(io));
    expect(s.queued).toHaveLength(1);
    expect(s.position).toEqual({ uidvalidity: 99, lastUid: 1 });
  });
  test('a catch-up from a date re-reads the days, and never moves the position back', async () => {
    const client = fakeClient([{ uid: 3, id: 'a@x' }, { uid: 4, id: 'b@x' }]);
    const { s, io } = fakeIo({ position: { uidvalidity: 7, lastUid: 9 } });
    await checkFolder(client, ACCOUNT, FOLDER, { ...ctx(io), since: new Date('2026-12-01T05:00:00Z') });
    expect(s.queued).toHaveLength(2);
    expect(s.position.lastUid).toBe(9);
  });
});

test.describe('searching, read by us', () => {
  const account = { id: 1, provider: 'gmail', host: 'imap.gmail.com', mailbox: 'orders@example.com', folders: [{ path: '[Gmail]/All Mail', name: '[Gmail]/All Mail' }, { path: '[Gmail]/Spam', name: '[Gmail]/Spam' }] };
  const yahoo = { id: 2, provider: 'yahoo', host: 'imap.mail.yahoo.com', mailbox: 'box@yahoo.com', folders: [{ path: 'Inbox', name: 'Inbox' }] };
  const clients = {
    1: fakeClient([{ uid: 1, id: 'g1@x', body: 'Order SP123456 is on the way' }, { uid: 2, id: 'g2@x', body: 'nothing' }]),
    2: fakeClient([{ uid: 9, id: 'y1@x', body: 'Thanks for order SP123456' }]),
  };
  const io = { accounts: async () => [account, yahoo], withAccount: async (a, fn) => fn(clients[a.id]) };

  test('every connected mailbox and folder; Gmail by its own exact-phrase search', async () => {
    const { emails } = await searchMail('SP123456', { io });
    expect(emails.map((e) => `${e.provider} ${e.folder}`).sort()).toEqual(['gmail [Gmail]/All Mail', 'gmail [Gmail]/Spam', 'yahoo Inbox']);
    expect(clients[1].calls.searches.at(-1)).toEqual({ gmraw: '"SP123456"' });
    expect(clients[2].calls.searches.at(-1)).toEqual({ text: 'SP123456' });
  });
  test('one mailbox down: the other is still searched, and the failure is said', async () => {
    const down = { ...io, withAccount: async (a, fn) => { if (a.id === 2) throw new Error('login refused'); return fn(clients[1]); } };
    const { emails, errors } = await searchMail('SP123456', { io: down });
    expect(emails.length).toBeGreaterThan(0);
    expect(errors).toEqual([{ mailbox: 'box@yahoo.com', error: 'login refused' }]);
  });
  test('order emails: Gmail All Mail only, and the text reads back as the same emails', async () => {
    const list = await orderEmails('SP123456', { io: { search: (t, o) => searchMail(t, { ...o, io }) } });
    expect(list).toHaveLength(1);
    expect(list[0].text).toContain('SP123456');
    expect(splitOrderEmails(joinOrderEmails(list))).toEqual(list.map((e) => ({ ...e, text: e.text })));
    expect(splitOrderEmails(joinOrderEmails([]))).toEqual([]);
  });
  test('a receipt by its number: not found without asking the parser; found → the scenario’s answer, with the mailbox', async () => {
    let parsed = 0;
    const none = await lookupReceipt('NOPE1234', { io: { search: async () => ({ emails: [] }), parse: async () => { parsed += 1; } } });
    expect(none).toEqual({ found: false });
    expect(parsed).toBe(0);
    const hit = { provider: 'yahoo', mailbox: 'box@yahoo.com', folder: 'Orders', subject: 'Receipt', from: 'a@b.c', date: '2026-12-08T15:00:00.000Z', text: 'x', html: '' };
    const out = await lookupReceipt('T123', {
      io: {
        search: async () => ({ emails: [hit] }),
        parse: async ({ tid, y_list }) => ({ body: JSON.stringify({ ok: true, transaction_id: tid, mailbox: 'yahoo', email: { folder: y_list[0].folder, subject: y_list[0].subject, date: y_list[0].date }, items: [] }) }),
      },
    });
    expect(out.found).toBe(true);
    expect(out.payload.mailbox).toBe('yahoo');
  });
  test('a receipt by its number inside a date window: the window first, every date when nothing is in it', async () => {
    const since = new Date('2026-12-09T05:00:00.000Z');
    const before = new Date('2026-12-10T05:00:00.000Z');
    const mk = (date) => ({ provider: 'gmail', mailbox: 'b@x.com', folder: '[Gmail]/All Mail', subject: `R ${date}`, from: 'a@b.c', date, text: 'x', html: '' });
    const parse = async ({ tid, y_list }) => ({ body: JSON.stringify({ ok: true, transaction_id: tid, email: { folder: y_list[0].folder, subject: y_list[0].subject, date: y_list[0].date }, n: y_list.length, items: [] }) });
    // Inside the window: one search, asked with the window, and only the emails truly inside it are read.
    let asked = [];
    const inside = await lookupReceipt('T123', { since, before, io: { parse,
      search: async (_t, o) => { asked.push(o); return { emails: [mk('2026-12-09T04:00:00.000Z'), mk('2026-12-09T15:00:00.000Z'), mk('2026-12-10T06:00:00.000Z')] }; } } });
    expect(asked).toEqual([{ perFolder: 5, since, before }]);
    expect(inside.found).toBe(true);
    expect(inside.widened).toBeUndefined();
    expect(inside.payload.n).toBe(1);
    expect(inside.payload.email.date).toBe('2026-12-09T15:00:00.000Z');
    // Nothing inside it: every date is searched, and the answer says so.
    asked = [];
    const wide = await lookupReceipt('T123', { since, before, io: { parse,
      search: async (_t, o) => { asked.push(o); return { emails: o.since ? [] : [mk('2026-11-01T15:00:00.000Z')] }; } } });
    expect(asked).toEqual([{ perFolder: 5, since, before }, { perFolder: 5 }]);
    expect(wide).toMatchObject({ found: true, widened: true });
    // Nowhere at all.
    expect(await lookupReceipt('T123', { since, io: { parse, search: async () => ({ emails: [] }) } })).toEqual({ found: false });
    // No window: one search, as before.
    asked = [];
    await lookupReceipt('T123', { io: { parse, search: async (_t, o) => { asked.push(o); return { emails: [mk('2026-11-01T15:00:00.000Z')] }; } } });
    expect(asked).toEqual([{ perFolder: 5 }]);
  });
  test('a refused login is explained, and the password is never in the message', () => {
    const msg = mailErrorText({ authenticationFailed: true, responseText: 'Invalid credentials (Failure)' }, 'gmail');
    expect(msg).toMatch(/APP PASSWORD/);
    expect(msg).toMatch(/Invalid credentials/);
  });
});

test.describe('Settings → Mailboxes (the API)', () => {
  test('admins only; the stored password never comes back', async ({ request }) => {
    test.skip(!db, 'needs a database');
    await db.query(
      `INSERT INTO mail_accounts (provider, username, mailbox, host, folders, pass_enc, enabled) VALUES ('yahoo', $1, $1, 'imap.mail.yahoo.com', '[{"path":"Inbox","name":"Inbox"}]', 'v1:SECRET-MARKER', false)`, [BOX]);
    expect((await request.get('/api/mail/accounts', { headers: bearer('warehouse') })).status()).toBe(403);
    expect((await request.get('/api/mail/accounts', { headers: bearer('supplier') })).status()).toBe(403);
    const r = await request.get('/api/mail/accounts', { headers: bearer('admin') });
    expect(r.status()).toBe(200);
    const text = await r.text();
    expect(text).toContain(BOX);
    expect(text).not.toContain('SECRET-MARKER');
    expect(text).not.toContain('pass_enc');
  });
  test('connect: a provider off the list, a bad address and a short password are refused before any login', async ({ request }) => {
    const post = (data) => request.post('/api/mail/accounts', { headers: bearer('admin'), data: { action: 'connect', ...data } });
    expect((await post({ provider: 'evil.example.com', email: 'a@b.co', password: 'abcdabcdabcdabcd' })).status()).toBe(400);
    expect((await post({ provider: 'gmail', email: 'not-an-address', password: 'abcdabcdabcdabcd' })).status()).toBe(400);
    expect((await post({ provider: 'gmail', email: 'a@b.co', password: 'short' })).status()).toBe(400);
  });
  test('searching the mailboxes is for admins, not for the rest of the staff', async ({ request }) => {
    expect((await request.get('/api/mail/search?q=order', { headers: bearer('ph_team') })).status()).toBe(403);
    expect((await request.get('/api/mail/search?q=order', { headers: bearer('warehouse') })).status()).toBe(403);
    expect((await request.get('/api/mail/search?q=ab', { headers: bearer('admin') })).status()).toBe(400);
  });
});

// ---- One class for every mail question, and the parser's lookups answered by us (2026-12-09) ----
test.describe('MailReader: the one way to ask the mailboxes', () => {
  test('with no mailbox connected and no Make hook there is nothing to ask, and it says so', async () => {
    const { MailReader, MailError } = await import('../api/_lib/mail-reader.js');
    const m = new MailReader();
    m.receiptHook = () => ''; m.orderEmailsHook = () => '';
    // (this suite's mail_accounts row is paused, so direct reading is off unless a dev has one connected)
    const st = await m.status();
    test.skip(st.on, 'a real mailbox is connected in this database');
    await expect(m.findReceipt('W998877')).rejects.toMatchObject({ kind: 'unconfigured' });
    await expect(m.orderEmails('W998877')).rejects.toBeInstanceOf(MailError);
    expect(m.canFindReceipts()).toBe(false);
  });
  test('a hook that is not an https address is a misconfiguration, not "no email"', async () => {
    const { MailReader } = await import('../api/_lib/mail-reader.js');
    const m = new MailReader();
    m.receiptHook = () => 'MAKE_RECEIPT_PARSER_URL=https://hook.example/abc';
    expect(m.receiptHookMisconfigured()).toBe(true);
    const st = await m.status();
    test.skip(st.on, 'a real mailbox is connected in this database');
    await expect(m.findReceipt('W998877')).rejects.toMatchObject({ kind: 'misconfigured' });
  });
});

test.describe('the receipt parser’s own lookups', () => {
  test('a model’s answer is read in the fixed format; a made-up or missing code is not a code', async () => {
    const { readNameAnswer } = await import('../api/_lib/receipt-parser/lookups.js');
    const a = readNameAnswer('STYLE: ib6651-001\nNAME: Air Jordan 4 Retro\nCOLORWAY: Black/Black\nBRAND: Jordan\nCONFIDENCE: High\nSOURCE: see https://www.nike.com/t/x (nike)\nREASON: matches BK/BK.');
    expect(a).toMatchObject({ found: true, style_sku: 'IB6651-001', brand: 'Jordan', confidence: 'high', source_url: 'https://www.nike.com/t/x' });
    expect(readNameAnswer('STYLE: NONE\nCONFIDENCE: low\nREASON: not found')).toMatchObject({ found: false, style_sku: null, confidence: null });
    expect(readNameAnswer('**STYLE**: `IH8223`').style_sku).toBe('IH8223');
    expect(readNameAnswer('STYLE: UNKNOWN').found).toBe(false);       // letters only: not a style code
    expect(readNameAnswer('I could not find it.').found).toBe(false);
  });
  test('the parser’s three web calls are answered here: a name once (then from memory), a UPC by the scanner’s lookup; anything else passes through', async () => {
    test.skip(!db, 'needs a database');
    const L = await import('../api/_lib/receipt-parser/lookups.js');
    const name = `E2E MBX SHOE ${stamp}-BK/BK`;
    const keep = { ...L.IO };
    const prevKey = process.env.OPENAI_API_KEY; const prevOff = process.env.RECEIPT_NAME_AI;
    let asked = 0; const passed = [];
    process.env.OPENAI_API_KEY = 'test-key'; delete process.env.RECEIPT_NAME_AI;
    L.IO.askModel = async () => { asked += 1; return { found: true, cached: false, style_sku: 'IB6651-001', product_name: 'E2E Shoe', colorway: 'Black/Black', brand: 'Jordan', confidence: 'high', source_url: null, reason: 'e2e' }; };
    L.IO.fetch = async (url) => { passed.push(String(url)); return { ok: true, status: 200, json: async () => ({ via: 'passed-through' }) }; };
    const hook = 'https://hook.us2.make.com/gp1redg9l3dwhq3o5f7ee8ga5m5m4wdk';
    const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });
    try {
      const [a, b] = await Promise.all([L.parserFetch(hook, post({ name, store: 'champs' })), L.parserFetch(hook, post({ name: ` ${name.toLowerCase()} `, store: 'champs' }))]);
      expect(await a.json()).toMatchObject({ ok: true, found: true, style_sku: 'IB6651-001', cached: false });
      expect((await b.json()).style_sku).toBe('IB6651-001');
      expect(asked).toBe(1);                                             // two lines, one question
      const again = await (await L.parserFetch(hook, post({ name, store: 'champs' }))).json();
      expect(again).toMatchObject({ found: true, cached: true, style_sku: 'IB6651-001' });
      expect(asked).toBe(1);                                             // remembered
      expect(passed).toEqual([]);                                        // Make was not asked
      // The model call failing is not a dead end: the Make helper is asked, as before.
      L.IO.askModel = async () => { throw new Error('boom'); };
      expect(await (await L.parserFetch(hook, post({ name: `${name} other`, store: 'champs' }))).json()).toEqual({ via: 'passed-through' });
      expect(passed).toEqual([hook]);
      // Anything that is not one of the three is passed on untouched.
      await L.parserFetch('https://stickballman12.com/api/sku-lookup?sku=IH8223', { method: 'GET' });
      expect(passed.at(-1)).toContain('/api/sku-lookup');
    } finally {
      Object.assign(L.IO, keep);
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prevKey;
      if (prevOff !== undefined) process.env.RECEIPT_NAME_AI = prevOff;
      await db.query(`DELETE FROM receipt_name_styles WHERE receipt_name LIKE 'E2E MBX SHOE %' OR receipt_name LIKE 'e2e mbx shoe %'`);
    }
  });
});
