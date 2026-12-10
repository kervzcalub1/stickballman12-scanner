// GET /api/mail/search?q=…                      (admin only) -> { ok, emails: [{ account, mailbox, folder, uid, subject, from, date }], errors }
// GET /api/mail/search?account=&folder=&uid=    (admin only) -> { ok, email: { subject, from, to, date, folder, text } }
//
// Search the connected mailboxes from our own server — an order number, a tracking number, a
// sender, any words (docs/context/mailboxes.md). Admin ONLY, and not the "Connect integrations"
// privilege: the order mailboxes also hold gift-card codes and password mail, so reading any
// email in them is more than connecting an account. Read-only: nothing is marked read.
import { send, applySecurity, rateLimit, requireAdmin } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { mail } from '../_lib/mail-reader.js';
import { htmlToText } from '../../src/lib/htmlText.js';

const MAX_TEXT = 200 * 1024;
// A receipt sent as HTML only (Nike's) has no plain-text part: its text is made from the HTML.
export const readable = (email) => (String(email?.text || '').trim() ? String(email.text) : htmlToText(email?.html));

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireAdmin(req, res);
  if (!user) return;
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const q = new URL(req.url, 'http://x').searchParams;
  try {
    if (q.get('uid')) {
      const email = await mail.read(Number(q.get('account')), String(q.get('folder') || ''), Number(q.get('uid')));
      if (!email) return send(res, 404, { ok: false, error: 'That email is not there any more.' });
      return send(res, 200, { ok: true, email: { subject: email.subject, from: email.from, to: email.to, date: email.date, folder: email.folder, mailbox: email.mailbox, text: readable(email).slice(0, MAX_TEXT) } });
    }
    const term = String(q.get('q') || '').trim().slice(0, 120);
    if (term.length < 3) return send(res, 400, { ok: false, error: 'Type at least 3 characters.' });
    const { emails, errors } = await mail.search(term, { bodies: false, perFolder: 15 });
    console.log(`[mail/search] ${user.username || user.name} searched the mailboxes (${emails.length} found)`);
    return send(res, 200, { ok: true, emails: emails.reverse().slice(0, 150), errors });
  } catch (e) {
    console.error('[mail/search]', e.message);
    return send(res, 502, { ok: false, error: e.message || 'The mailbox search failed.' });
  }
}
