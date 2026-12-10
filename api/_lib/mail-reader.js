// MailReader — the ONE way this app reads the order mailboxes (docs/context/mailboxes.md).
//
//   import { mail } from './mail-reader.js';
//
//   await mail.status()                  { on, gmail, receipts, orderEmails }  what can be asked right now
//   await mail.search('SP2515272')       every email carrying those words, across Gmail + Yahoo
//   await mail.read(account, folder, uid)one email, whole
//   await mail.findReceipt('T0300…')     an order number → the shop's email → the parsed receipt
//   await mail.orderEmails('1Z16G2…')    every email carrying an order / tracking number, as text
//   await mail.parse(email)              one raw email → a receipt (or "not a receipt")
//   await mail.check({ by, since })      "Check mailboxes": fetch what is new and file the receipts
//
// Any feature that needs mail calls these — it does not open a mailbox, call a Make webhook or
// carry its own fallback. The connection itself (IMAP, app passwords, folders, positions) is
// api/_lib/mailboxes.js; the reading of a receipt is api/_lib/receipt-parser.
//
// MAKE IS THE WAY BACK, in one place. Each of the two lookups still knows its old Make scenario
// (MAKE_RECEIPT_PARSER_URL, MAKE_ORDER_EMAILS_URL). It is asked only when our own connection
// cannot answer: direct reading is off / no mailbox is connected, or the mailbox failed (a
// cancelled app password). With both unset there is no Make anywhere in the path.
import {
  mailDirect, mailDirectOn, mailDirectGmailOn, searchMail, readMail, lookupReceipt, orderEmails as directOrderEmails,
  startMailCheck, mailCheckState, ORDER_EMAIL_SEP,
} from './mailboxes.js';
import { parseReceiptEmail } from './receipt-parser/index.js';

const env = (k) => String(process.env[k] || '').trim();
const isHttps = (v) => { try { return new URL(v).protocol === 'https:'; } catch { return false; } };

/** What went wrong, in a form a handler can turn into the right status. */
export class MailError extends Error {
  constructor(kind, message) { super(message); this.name = 'MailError'; this.kind = kind; }   // unconfigured | misconfigured | timeout | failed
}

/** The Make "order emails" answer → [{ subject, from, date, text }]. */
export function splitOrderEmails(raw) {
  return String(raw || '').split(`\n${ORDER_EMAIL_SEP}\n`).map((p) => {
    const f = (k) => (p.match(new RegExp(`^@@${k}@@ ?(.*)$`, 'm')) || [])[1]?.trim() || '';
    const at = p.indexOf('@@TEXT@@\n');
    return { subject: f('SUBJECT'), from: f('FROM'), date: f('DATE'), text: at < 0 ? '' : p.slice(at + 9) };
  }).filter((e) => e.subject || e.text.trim());
}

// POST and READ the answer inside one time limit: a scenario that sends its headers and then
// stalls must end in "took too long", not hang the request. -> { ok, status, text }
async function postJson(url, body, ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, text: await r.text() };
  } catch (e) {
    throw new MailError(e.name === 'AbortError' ? 'timeout' : 'failed', e.name === 'AbortError' ? 'The mailbox search took too long.' : `The mailbox search could not be reached (${e.cause?.code || e.message}).`);
  } finally { clearTimeout(timer); }
}

export class MailReader {
  // The old Make scenarios: asked only when our own connection cannot answer.
  receiptHook() { return env('MAKE_RECEIPT_PARSER_URL'); }
  orderEmailsHook() { return env('MAKE_ORDER_EMAILS_URL'); }

  /** What can be asked right now. `on` / `gmail` = our own connection; the rest include the way back. */
  async status() {
    const d = await mailDirect();
    return {
      on: d.on, gmail: d.gmail,
      receipts: d.on || isHttps(this.receiptHook()),
      orderEmails: d.gmail || isHttps(this.orderEmailsHook()),
    };
  }
  // The same two answers without waiting (remembered for a few seconds), for code that cannot await.
  canFindReceipts() { return mailDirectOn() || isHttps(this.receiptHook()); }
  canFindOrderEmails() { return mailDirectGmailOn() || isHttps(this.orderEmailsHook()); }
  /** The receipt hook is set to something that is not an https address (a pasting mistake). */
  receiptHookMisconfigured() { const v = this.receiptHook(); return !!v && !isHttps(v); }

  /** Every email carrying `term`. -> { emails, errors } (see mailboxes.searchMail). */
  search(term, opts) { return searchMail(term, opts); }
  /** One email, whole. */
  read(accountId, folder, uid) { return readMail(accountId, folder, uid); }
  /** One raw email → `{ post, skip?, parsed? }` (the receipt, or why it is not one). */
  parse(email, opts) { return parseReceiptEmail(email, opts); }
  /** "Check mailboxes". -> { started, at?, since?, why? } */
  check(opts) { return startMailCheck(opts); }
  checkState() { return mailCheckState(); }

  /**
   * An order / transaction number → the shop's email, read as a receipt.
   * -> { found: false, via } | { found: true, payload, via }      via = 'direct' | 'make'
   * `since` / `before` (Dates) look in that window first — quicker — and in every date when nothing
   * is there (`widened: true`). Our own connection only: the Make scenario takes no dates.
   * Throws MailError: unconfigured (nothing to ask), misconfigured, timeout, failed.
   */
  async findReceipt(number, { timeoutMs = 45_000, since = null, before = null } = {}) {
    const id = String(number || '').trim();
    const hook = this.receiptHook();
    let why = null;
    if ((await mailDirect()).on) {
      try { return { ...(await lookupReceipt(id, { since, before })), via: 'direct' }; }
      catch (e) { why = e; console.warn('[mail] our mailboxes could not answer a receipt lookup:', e.message); }
    }
    if (!hook) throw new MailError(why ? 'failed' : 'unconfigured', why ? 'The mailbox search is not working right now.' : 'Finding receipts by email is not configured on this server.');
    if (!isHttps(hook)) throw new MailError('misconfigured', 'The receipt webhook is not a valid https address.');
    const r = await postJson(hook, { transaction_id: id }, timeoutMs);
    let payload = null;
    try { payload = JSON.parse(r.text); } catch { /* not JSON: handled below */ }
    // The scenario's own "no such email" is a 404 WITH its JSON body — an answer, not a fault.
    if (payload && payload.ok === false && payload.error === 'not_found') return { found: false, via: 'make' };
    if (!r.ok || !payload || payload.ok !== true) throw new MailError('failed', `the mailbox search answered ${r.status}`);
    return { found: true, payload, via: 'make' };
  }

  /**
   * Every email that carries an order or tracking number → [{ subject, from, date, text }],
   * oldest first. Gmail's All Mail (the scope the costs and parcel readers were tuned on).
   */
  async orderEmails(term, { timeoutMs = 45_000 } = {}) {
    const q = String(term || '').trim();
    const hook = this.orderEmailsHook();
    let why = null;
    if ((await mailDirect()).gmail) {
      try { return await directOrderEmails(q); }
      catch (e) { why = e; console.warn('[mail] our mailboxes could not answer an order-email search:', e.message); }
    }
    if (!isHttps(hook)) throw new MailError(why ? 'failed' : 'unconfigured', why ? `the mailbox search failed: ${why.message}` : 'The mailbox search is not set up on this server.');
    const r = await postJson(hook, { order: q }, timeoutMs);
    const { text } = r;
    if (!r.ok || !text.includes('@@SUBJECT@@')) throw new MailError('failed', `the mailbox search answered ${r.status}`);
    return splitOrderEmails(text);
  }
}

/** The one instance everything uses. */
export const mail = new MailReader();
