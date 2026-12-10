// GET /api/mail/order-find?q=…[&from=YYYY-MM-DD][&to=YYYY-MM-DD]   (admin only; the days are EST, both included)
//   -> { ok, on, searched, tried: [{ term, found }], emails: [{ account, mailbox, folder, uid,
//        subject, from, date, receipt, why?, store?, orderNumber?, pairs?, total?, hasTerm,
//        attachments: [{ name, type, size }], barcodes: [{ name, text, format }], barcodeVsOrder? }], errors }
//
// Order Email Finder (docs/context/order-email-finder.md): an order number — typed, or scanned
// off a paper receipt's barcode — → every email in the connected mailboxes that carries it, and
// what our receipt parser reads in each one (store, order number, pairs, total).
//
// A test bench, so it costs nothing to press: the parser runs with its lookups OFF (no AI name
// search, no UPC calls) and nothing is filed, marked read or changed anywhere.
//
// Admin ONLY, like /api/mail/search: the order mailboxes also hold gift-card codes and password
// mail, and this lists any email that carries the words asked for.
import { send, applySecurity, rateLimit, requireAdmin } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { mail } from '../_lib/mail-reader.js';
import { describeAttachments } from '../_lib/mail-barcode.js';
import { searchTerms, estDayWindow } from '../../src/lib/orderEmailFinder.js';

const WHY = { not_a_receipt: 'A shipping notice, an advert, or something else with no order lines', empty: 'The email has no text' };
const money = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };

export function barcodeVsOrder(barcode, orderNumber) {
  const b = String(barcode).toUpperCase();
  const o = String(orderNumber).toUpperCase();
  return b === o ? 'same' : b.includes(o) ? 'inside' : 'different';
}

/** One email + the receipt parser's reading of it → the row the page shows. */
async function describe(full, term, parse) {
  const { attachments: files, ...email } = full;          // the parser is not handed the files
  const { attachments, barcodes } = describeAttachments(files);
  const row = {
    attachments, barcodes,
    account: email.account, mailbox: email.mailbox, folder: email.folder, uid: email.uid,
    subject: String(email.subject || '').slice(0, 300), from: String(email.from || '').slice(0, 200), date: email.date || '',
    receipt: false,
  };
  let out = null;
  try { out = await parse(email, { lookups: false }); }
  catch (e) { return { ...row, why: `The parser could not read it (${String(e.message).slice(0, 120)})`, hasTerm: false }; }
  if (!out?.post || !out.parsed) return { ...row, why: WHY[out?.skip] || 'The reader found no order in it', hasTerm: false };
  const p = out.parsed;
  const items = Array.isArray(p.items) ? p.items : [];
  const orderNumber = p.order_number ? String(p.order_number) : null;
  return {
    ...row, receipt: true,
    store: p.store || null,
    orderNumber,
    pairs: items.reduce((n, it) => n + (parseInt(it.qty, 10) || 1), 0),
    total: money(p.totals?.total),
    // The order number the parser read IS what was asked for (not just somewhere in the text).
    hasTerm: !!orderNumber && orderNumber.toUpperCase() === term.toUpperCase(),
    // Does the email's barcode hold the order number? ('same' · 'inside' = with more around it · 'different')
    ...(barcodes.length && orderNumber ? { barcodeVsOrder: barcodeVsOrder(barcodes[0].text, orderNumber) } : {}),
  };
}

/**
 * The search itself, apart from the HTTP wrapper so the test can hand it stand-ins.
 * Each term is tried in order and the first one that finds any email wins.
 */
export async function findOrderEmails(q, { from = '', to = '', io = {} } = {}) {
  const search = io.search || ((t, o) => mail.search(t, o));
  const parse = io.parse || ((e, o) => mail.parse(e, o));
  const tried = [];
  const win = estDayWindow(from, to);
  let found = { emails: [], errors: [] };
  let searched = null;
  for (const term of searchTerms(q)) {
    const r = await search(term, { bodies: true, attachments: true, perFolder: 10, ...(win.since ? { since: win.since } : {}), ...(win.before ? { before: win.before } : {}) });
    // The exact window, by the email's own date (a mail server's day filter is only whole days).
    const inWindow = r.emails.filter((e) => {
      const t = Date.parse(e.date);
      if (Number.isNaN(t)) return !win.since && !win.before;
      return (!win.since || t >= win.since.getTime()) && (!win.before || t < win.before.getTime());
    });
    tried.push({ term, found: inWindow.length });
    found = { emails: inWindow, errors: r.errors || [] };
    searched = term;
    if (inWindow.length) break;
  }
  const rows = [];
  for (const e of [...found.emails].reverse().slice(0, 60)) rows.push(await describe(e, searched, parse));   // newest first
  // The receipt whose order number is the one asked for goes to the top, then other receipts.
  rows.sort((a, b) => (Number(b.hasTerm) - Number(a.hasTerm)) || (Number(b.receipt) - Number(a.receipt)));
  return { searched, tried, from: win.from, to: win.to, emails: rows, errors: found.errors };
}

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireAdmin(req, res);
  if (!user) return;
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const sp = new URL(req.url, 'http://x').searchParams;
  const q = String(sp.get('q') || '');
  if (!searchTerms(q).length) return send(res, 400, { ok: false, error: 'Type or scan at least 3 characters.' });
  try {
    const { on } = await mail.status();
    if (!on) return send(res, 200, { ok: true, on: false, searched: null, tried: [], emails: [], errors: [] });
    const out = await findOrderEmails(q, { from: String(sp.get('from') || ''), to: String(sp.get('to') || '') });
    console.log(`[mail/order-find] ${user.username || user.name} looked for an order email (${out.emails.length} found)`);
    return send(res, 200, { ok: true, on: true, ...out });
  } catch (e) {
    console.error('[mail/order-find]', e.message);
    return send(res, 502, { ok: false, error: e.message || 'The mailbox search failed.' });
  }
}
