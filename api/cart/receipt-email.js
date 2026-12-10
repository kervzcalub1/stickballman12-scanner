// POST /api/cart/receipt-email  { cartId, transactionId, auto?, from?, to? }  -> { ok, found, rows, email, widened?, … }
//   from / to: EST days ('YYYY-MM-DD', both included). The mailbox is searched inside them first,
//   which is quicker; nothing there → every date is searched and the answer carries `widened`.
//   auto: the number was READ OFF an uploaded receipt (photo / PDF / paste), not typed. The page
//   asks by itself then, so an email that has no lines on it is not filed as the receipt — nobody
//   chose that number, and a tracking email must not land on the request as evidence.
// POST /api/cart/receipt-email  { cartId, fileId }         -> the same answer, read off an email
//                                                             ALREADY FILED on the request
//
// The receipt is usually already in a mailbox: the shop emailed it to the ordering
// account the moment the buyer paid. Asking the buyer to screenshot that email and
// upload it, then paying a model to read the screenshot, is two lossy steps around a
// document we can fetch exactly. So the buyer types the transaction / order number off
// the email and a Make.com scenario ("Receipt parser — API → email → JSON", id 6282792)
// searches the ordering mailboxes for it and answers with the lines it parsed.
//
// THE SCENARIO IS A READER, NOT A DECIDER — the same rule `receipt-read` lives by.
// Its rows land in the same editable review table, the same arithmetic check runs
// against the receipt's own printed totals, and nothing is committed until a person
// has looked. A short numeric id can substring-match an unrelated email (a tracking
// number, say), and the scenario then answers 200 with no store and no items — that is
// why `email` (subject / from / date) is returned alongside the rows: the buyer is shown
// WHICH email was read and can say "that's not it".
//
// The webhook URL is the only secret (a bearer credential — anyone holding it can run
// the scenario against the mailboxes), so it lives in MAKE_RECEIPT_PARSER_URL and is
// only ever called from here. The response is synchronous; Make's ceiling for a
// synchronous webhook answer is 40 s, so the client timeout sits above it.
//
// When the scenario includes the email's plain text, that text is filed on the request
// as the receipt itself (`buy-carts/<code>/receipt-<ts>.txt`), which is what stamps
// `receipt_at` — "a receipt was received" is a closing condition and the auditor reads
// that file, so an email found by number must leave the same evidence a photo would.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from '../_lib/util.js';
import { getBuyCart, getBuyCartFile, addBuyCartFile, logCartEvent, dbConfigured } from '../_lib/db.js';
import { cartVisibleTo, requireBuyerAccess } from '../_lib/buycart.js';
import { presignPutUrl, getObject, r2Configured } from '../_lib/r2.js';
import { parseReceiptEmail } from '../_lib/receipt-parser/index.js';
import { checkReceiptRead } from '../../src/lib/receiptCheck.js';
import { resolveReceiptUpcs, IO as UPC_IO } from '../_lib/receipt-ai.js';
import { sized } from './receipt-upcs.js';
import { gtinValid } from '../../src/lib/gtin.js';
import { mail, MailError } from '../_lib/mail-reader.js';
import { estDayWindow } from '../../src/lib/orderEmailFinder.js';

const TIMEOUT_MS = 45_000;
// The scenario caps its own text at ~64 KB; this is a belt for the braces.
const MAX_TEXT = 128 * 1024;

// The search goes through the one MailReader (api/_lib/mail-reader.js): our own connection to the
// mailboxes, with the Make scenario as its way back. These three are kept for what imports them.
export const hookUrl = () => mail.receiptHook();
export const receiptEmailConfigured = () => mail.canFindReceipts();
export const receiptEmailMisconfigured = () => mail.receiptHookMisconfigured();

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
const str = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

/**
 * One parsed item from the scenario → one row of the review table, the shape
 * `receipt-read` and `parseReceipt` both produce. Exported for the test.
 *
 * `style_id` is the manufacturer code the rest of the app keys on (FJ6245-106, IH8223);
 * `sku` is the store's own code (an adidas article number, the first twelve digits of a
 * Champs code — NOT a UPC). The style id is preferred and the store code is the
 * fallback, never a UPC: a row keyed on a UPC would match nothing downstream.
 * `final_price` is the line total after discounts, so the unit price is derived from it
 * and the quantity rather than taken from the pre-discount `list_price`.
 */
export function rowFromItem(it) {
  const qty = Math.min(Math.max(parseInt(it?.qty, 10) || 1, 1), 999);
  const totalPrice = num(it?.final_price);
  const sku = String(it?.style_id || it?.sku || '').trim().toUpperCase().slice(0, 40);
  const name = str(it?.name, 200);
  const upc = str(it?.upc, 20);
  return {
    sku,
    size: str(it?.size, 20),
    qty,
    totalPrice,
    unitPrice: totalPrice != null && qty > 0 ? Math.round((totalPrice / qty) * 100) / 100 : null,
    name,
    upc,
    source: 'email',
    // A pair the catalogue couldn't name is still a pair on the receipt. It stays as a row with
    // the reason on it; `cart/receipt` refuses to save it until a person types the style code.
    ...(sku ? {} : { note: `${name || 'This pair'} — no style code found${upc ? ` for UPC ${upc}` : ''}. Read it off the box and type it in.` }),
  };
}

/** Everything the review step needs, from one scenario answer. Exported for the test. */
export function readingFromPayload(p) {
  const rows = (Array.isArray(p?.items) ? p.items : []).slice(0, 300).map(rowFromItem).filter((r) => r.sku || r.name || r.totalPrice != null);
  const t = p?.totals || {};
  const subtotal = num(t.subtotal);
  const tax = num(t.tax);
  const statedTotal = num(t.total);
  const itemsSold = Number.isFinite(Number(t.item_count_stated)) ? Number(t.item_count_stated) : null;
  const check = checkReceiptRead({ rows, subtotal, itemsSold, statedTotal, tax });
  const email = {
    subject: str(p?.email?.subject, 300),
    from: str(p?.email?.from, 200),
    date: str(p?.email?.date_iso, 40) || str(p?.email?.date, 80),
    // Where it was found — a Yahoo folder name, or "[Gmail]/All Mail". The buyer
    // reads this as "it was in the Footlocker folder", which is how they know the
    // right email was matched.
    folder: str(p?.email?.folder ?? p?.folder, 120),
    text: str(p?.email?.text, MAX_TEXT),
  };
  return {
    rows, subtotal, tax, statedTotal, itemsSold, check, email,
    store: str(p?.store, 40),
    mailbox: str(p?.mailbox, 20),
    warnings: (Array.isArray(p?.warnings) ? p.warnings : []).map((w) => String(w).slice(0, 200)).slice(0, 20),
  };
}

/**
 * Read an email's text with OUR copy of the parser (receipt-parser), the one "Check mailboxes"
 * uses. Costs no Make run and needs no mailbox search. Null when it isn't a receipt.
 * Exported for the test.
 */
export async function readingFromEmailText({ text, subject = '', from = '', date = '', folder = '' }) {
  const out = await parseReceiptEmail({ text, subject, from, date, folder, html: '', mailbox: 'filed' });
  if (!out?.post || !out.parsed) return null;
  return readingFromPayload({
    ...out.parsed,
    email: { subject, from, date_iso: out.parsed.received_at, folder, text: null },
  });
}

/**
 * Lines the email names only by UPC (a Nike store receipt prints no style code) → their style
 * code and size, through the SAME lookup a scan at receiving uses (`resolveUpc`: StockX, Nike's
 * feed, our own stock, Alias). The parser asks one source, once, for every line at the same
 * moment; on a 30-pair receipt that came back empty for all of them (2026-12-09) while the
 * scanner named each pair. Lines that already have a style code are not touched.
 * Exported for the test.
 */
const UPC_AT_ONCE = 5;
export async function fillRowsFromUpcs(rows) {
  const need = rows.filter((r) => r.upc && !r.sku && gtinValid(r.upc));
  if (!need.length) return rows;
  // Asked a few at a time, each UPC once; the pass below goes line by line and finds every
  // answer (a miss included) already there.
  const cache = new Map();
  const upcs = [...new Set(need.map((r) => r.upc))];
  for (let i = 0; i < upcs.length; i += UPC_AT_ONCE) {
    const batch = upcs.slice(i, i + UPC_AT_ONCE);
    batch.forEach((u) => cache.set(u, Promise.resolve().then(() => UPC_IO.resolveUpc(u)).catch(() => null)));
    await Promise.all(batch.map((u) => cache.get(u)));
  }
  // Without the "no style code found" note the reading put on them: the lookup writes its own.
  const done = await resolveReceiptUpcs(need.map(({ note, ...r }) => r), [], { cache });
  const byRow = new Map(need.map((r, i) => [r, done[i]]));
  return rows.map((r) => {
    const hit = byRow.get(r);
    if (!hit) return r;
    return hit.sku ? sized({ ...hit, sku: String(hit.sku).toUpperCase().slice(0, 40) }) : { ...r, note: hit.note || r.note };
  });
}
const withUpcs = async (reading) => {
  if (!reading?.rows?.length) return reading;
  try { return { ...reading, rows: await fillRowsFromUpcs(reading.rows) }; }
  catch (e) { console.error('[cart/receipt-email] upc lookup', e.message); return reading; }
};

/** A file written by fileEmailAsReceipt, split back into its header lines and the email's text. */
export function splitFiledEmail(raw) {
  const s = String(raw || '');
  const at = s.indexOf('\n\n');
  const head = at < 0 ? '' : s.slice(0, at);
  const field = (k) => (head.match(new RegExp(`^${k}: (.*)$`, 'm')) || [])[1] || '';
  return {
    transactionId: field('Transaction'), subject: field('Subject'), from: field('From'),
    date: field('Date'), folder: field('Folder'), text: at < 0 ? s : s.slice(at + 2),
  };
}

/** The email as the receipt on file: a text object in our bucket, then the row. */
async function fileEmailAsReceipt({ cart, transactionId, email, actor }) {
  const key = `buy-carts/${cart.cart_code}/receipt-${Date.now()}.txt`;
  const header = [
    `Transaction: ${transactionId}`,
    email.subject ? `Subject: ${email.subject}` : null,
    email.from ? `From: ${email.from}` : null,
    email.date ? `Date: ${email.date}` : null,
    email.folder ? `Folder: ${email.folder}` : null,
    '',
  ].filter((l) => l != null).join('\n');
  const body = Buffer.from(`${header}\n${email.text}`, 'utf8');
  const put = await fetch(presignPutUrl({ key }), {
    method: 'PUT', body, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  if (!put.ok) throw new Error(`R2 PUT ${key} failed (${put.status})`);
  return addBuyCartFile({
    cartId: cart.id, kind: 'receipt', key,
    name: `Email receipt ${transactionId}.txt`, contentType: 'text/plain', sizeBytes: body.length, actor,
  });
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['supplier', 'warehouse', 'ph_team']);
  if (!user) return;
  if (!(await requireBuyerAccess(req, res, user))) return;
  // Every call is two mailbox searches and a handful of catalogue lookups on the Make
  // side; a buyer retrying a mistyped number is fine, a loop is not.
  if (!rateLimit(req, { windowMs: 60_000, max: 12 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded — wait a minute before searching again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const cartId = Number(body.cartId);
  // Order numbers are whatever the shop prints — digits, dashes, letters. Kept as a
  // string and never coerced: a leading zero is part of the number.
  const transactionId = String(body.transactionId ?? '').trim().slice(0, 80);
  const fileId = body.fileId == null ? null : Number(body.fileId);
  if (!Number.isInteger(cartId)) return send(res, 400, { ok: false, error: 'Which buying request?' });
  if (fileId != null && !Number.isInteger(fileId)) return send(res, 400, { ok: false, error: 'Which receipt?' });
  if (fileId == null && !/^[A-Za-z0-9][A-Za-z0-9 ._\-#/]*$/.test(transactionId) || (fileId == null && transactionId.length < 4))
    return send(res, 400, { ok: false, error: 'Enter the transaction or order number as it appears on the email.' });

  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return send(res, 404, { ok: false, error: 'That buying request does not exist.' });
    if (!cartVisibleTo(user, cart)) return send(res, 403, { ok: false, error: 'You do not have access to this request.' });
    if (user.role === 'supplier' && !isPrivileged(user.role) && Number(cart.buyer_user_id) !== Number(user.uid))
      return send(res, 403, { ok: false, error: 'You do not have access to this request.' });
    if (['closed', 'cancelled', 'written_off'].includes(cart.status))
      return send(res, 409, { ok: false, error: 'This request is finished — its receipt cannot change.' });

    // The email is already on file: read THAT. Finding it and saving its lines are two steps, and
    // the rows of the first live only on the screen — so someone who leaves before ticking and
    // saving must be able to come back without another mailbox search.
    if (fileId != null) {
      const file = await getBuyCartFile(cartId, fileId);
      if (!file || file.kind !== 'receipt')
        return send(res, 404, { ok: false, error: 'That receipt is not on this request.' });
      if (!String(file.content_type || '').startsWith('text/'))
        return send(res, 409, { ok: false, error: 'That receipt is not an email.' });
      if (!r2Configured()) return send(res, 503, { ok: false, error: 'File storage is not configured.' });
      const filed = splitFiledEmail((await getObject(file.r2_key)).toString('utf8'));
      const reading = await withUpcs(await readingFromEmailText(filed));
      await logCartEvent({
        cartId, kind: 'receipt_email_read', actor: user,
        body: reading
          ? `${reading.rows.length} lines read from the filed email “${file.name || 'receipt'}”`
            + (reading.statedTotal == null ? '' : reading.check.ok ? ' · agrees with the receipt’s own totals' : ` · ${reading.check.problems.length} discrepancy(ies) flagged`)
          : `The filed email “${file.name || 'receipt'}” did not read as a receipt`,
      });
      if (!reading?.rows.length)
        return send(res, 200, { ok: true, found: true, rows: [], transactionId: filed.transactionId, email: { subject: filed.subject }, warnings: [] });
      return send(res, 200, { ok: true, found: true, transactionId: filed.transactionId, ...reading, file });
    }

    // After the access checks, not before: whether this server can search a mailbox is
    // an answer for somebody allowed to ask, and a stranger gets the same 403 either way.
    let payload;
    let widened = false;
    try {
      const win = estDayWindow(String(body.from || ''), String(body.to || ''));
      const out = await mail.findReceipt(transactionId, { timeoutMs: TIMEOUT_MS, since: win.since, before: win.before });
      widened = out.widened === true;
      if (!out.found) {
        await logCartEvent({ cartId, kind: 'receipt_email_read', actor: user, body: `No email found for “${transactionId}”${body.auto === true ? ' (the number printed on the uploaded receipt)' : ''}` });
        return send(res, 200, {
          ok: true, found: false, transactionId,
          error: 'No email with that number in the ordering mailboxes. Check the number, or upload the receipt instead.',
        });
      }
      payload = out.payload;
    } catch (e) {
      if (!(e instanceof MailError)) throw e;
      console.error('[cart/receipt-email]', e.kind, e.message);
      if (e.kind === 'unconfigured') return send(res, 503, { ok: false, error: 'Finding receipts by email is not configured on this server.' });
      if (e.kind === 'misconfigured') return send(res, 503, { ok: false, error: 'Finding receipts by email is misconfigured on this server (the webhook URL is not a valid https address).' });
      if (e.kind === 'timeout') return send(res, 504, { ok: false, error: 'The mailbox search took too long. Try again, or upload the receipt.' });
      // The reason (a cancelled app password, say) is on the mailbox in Settings, for an admin.
      return send(res, 502, { ok: false, error: 'The mailbox search did not answer. Try again in a moment, or upload the receipt. If it keeps failing, an admin should check Settings → Mailboxes.' });
    }

    const auto = body.auto === true;
    let reading = readingFromPayload(payload);
    let file = null;
    // Evidence first, lines second — the same order the upload path follows. A missing
    // bucket is logged and the lines still come back: the buyer can attach a screenshot.
    const fileIt = async () => {
      if (file || !reading.email.text || !r2Configured()) return;
      try { file = await fileEmailAsReceipt({ cart, transactionId, email: reading.email, actor: user }); }
      catch (e) { console.error('[cart/receipt-email] file', e.message); reading.warnings.push('evidence_not_filed'); }
    };
    if (!auto) await fileIt();
    // Make's lookups can come back empty on a receipt that reads fine. The text is what counts, so
    // read it here before telling a person "nothing on it read as a purchased item".
    if (!reading.rows.length && reading.email.text) {
      try {
        const again = await readingFromEmailText({
          text: reading.email.text, subject: reading.email.subject || '', from: reading.email.from || '',
          date: reading.email.date || '', folder: reading.email.folder || '',
        });
        if (again?.rows.length) reading = { ...again, email: reading.email, warnings: [...reading.warnings, ...again.warnings, 'read_on_our_server'] };
      } catch (e) { console.error('[cart/receipt-email] local read', e.message); }
    }

    // A line the email names only by its UPC gets its style code and size the way a scan does.
    reading = await withUpcs(reading);

    // Asked by the page itself: filed only now that it is known to carry lines.
    if (auto && reading.rows.length) await fileIt();

    await logCartEvent({
      cartId, kind: 'receipt_email_read', actor: user,
      body: `${reading.rows.length} lines read from email “${reading.email.subject || transactionId}”`
        + (auto ? ` · found by the number ${transactionId} printed on the uploaded receipt` : '')
        + (reading.store ? ` (${reading.store})` : '')
        + (file ? ' · filed as the receipt' : '')
        + (reading.statedTotal == null ? '' : reading.check.ok ? ' · agrees with the receipt’s own totals' : ` · ${reading.check.problems.length} discrepancy(ies) flagged`)
        + (reading.warnings.length ? ` · warnings: ${reading.warnings.join(', ')}` : ''),
    });

    const { text, ...email } = reading.email;   // the text is on file, not in the answer
    return send(res, 200, { ok: true, found: true, transactionId, ...reading, email, file, ...(widened ? { widened: true } : {}) });
  } catch (e) {
    console.error('[cart/receipt-email]', e.name, e.message);
    return send(res, 500, { ok: false, error: 'Could not search for that receipt.' });
  }
}
