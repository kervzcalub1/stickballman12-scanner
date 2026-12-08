// /api/mail/accounts   (ADMIN ONLY) — Settings → Mailboxes
//   GET  -> { ok, canStore, providers, accounts, direct, autoMinutes, make }
//   POST { action: 'connect', provider, email, password }   log in, then save (the password encrypted)
//        { action: 'test', id }                             log in again, list the server's folders
//        { action: 'folders', id, folders: [path] }         which folders are read
//        { action: 'enable', id, enabled }                  pause / resume one mailbox
//        { action: 'remove', id }
//        { action: 'direct', on }                           read mail ourselves, or through Make
//        { action: 'auto', minutes }                        0 = only when someone presses the button
//
// The mailboxes our own server reads over IMAP, without Make (docs/context/mailboxes.md). The
// password is an APP PASSWORD made at Google / Yahoo for this; it is checked by logging in,
// stored encrypted (secrets.js — no key on the server = refused, never stored as typed), and is
// not in any answer from here. The mail server is picked from a fixed list: a caller cannot make
// this server connect to a host of their choosing.
import { getJsonBody, send, applySecurity, rateLimit, requireAdmin } from '../_lib/util.js';
import {
  dbConfigured, getSetting, setSetting, listMailAccounts, mailAccountWithSecret, saveMailAccount,
  setMailAccountFolders, setMailAccountEnabled, deleteMailAccount, noteMailAccountOk, noteMailAccountError,
} from '../_lib/db.js';
import { secretsConfigured, encryptSecret } from '../_lib/secrets.js';
import {
  MAIL_PROVIDERS, tryMailLogin, listAccountFolders, defaultFolders, forgetMailDirect, dropMailConnection,
} from '../_lib/mailboxes.js';

const AUTO = [0, 15, 30, 60];
let connectTries = [];   // every connect is a login at Google / Yahoo, whoever asks
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isHttps = (k) => { try { return new URL(String(process.env[k] || '').trim()).protocol === 'https:'; } catch { return false; } };

async function overview() {
  const [accounts, sw, auto] = await Promise.all([listMailAccounts(), getSetting('mail_direct'), getSetting('mail_auto_minutes')]);
  return {
    ok: true,
    canStore: secretsConfigured(),
    providers: Object.entries(MAIL_PROVIDERS).map(([key, p]) => ({ key, label: p.label })),
    accounts,
    direct: sw !== 'off',
    autoMinutes: Number(auto) || 0,
    // What is still wired to Make on this server — the way back if direct reading is switched off.
    make: { check: isHttps('RECEIPT_SWEEP_HOOK_URL'), lookup: isHttps('MAKE_RECEIPT_PARSER_URL'), orders: isHttps('MAKE_ORDER_EMAILS_URL') },
  };
}

export default async function handler(req, res) {
  applySecurity(req, res);
  // Admin only, NOT the “Connect integrations” privilege: whoever chooses the mailboxes chooses
  // what every receipt and cost lookup trusts (a mailbox of their own could feed it forged mail).
  const user = requireAdmin(req, res);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 40 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const by = user.name || user.username || '';

  try {
    if (req.method === 'GET') return send(res, 200, await overview());
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
    const body = await getJsonBody(req);
    const id = Number(body.id);

    if (body.action === 'connect') {
      // Each try is a login at Google / Yahoo: a handful a minute is plenty, and more looks like guessing.
      const provider = String(body.provider || '').toLowerCase();
      const known = MAIL_PROVIDERS[provider];
      if (!known) return send(res, 400, { ok: false, error: 'Pick Gmail or Yahoo.' });
      const email = String(body.email || '').trim().slice(0, 200);
      if (!EMAIL_RE.test(email)) return send(res, 400, { ok: false, error: 'Type the mailbox’s full email address.' });
      // Google and Yahoo show the app password in groups of four: the spaces are not part of it.
      const password = String(body.password || '').replace(/\s+/g, '').slice(0, 200);
      if (password.length < 8) return send(res, 400, { ok: false, error: 'Paste the app password (16 letters).' });
      if (!secretsConfigured())
        return send(res, 503, { ok: false, error: 'This server has no encryption key (BUY_GC_KEY), so the password cannot be stored safely. Tell the developer.' });

      // Counted only now, after the form is valid: every try from here is a login at Google / Yahoo.
      const now = Date.now();
      connectTries = connectTries.filter((t) => now - t < 60_000);
      if (connectTries.length >= 6) return send(res, 429, { ok: false, error: 'Too many tries — wait a minute.' });
      connectTries.push(now);
      let serverFolders;
      try { serverFolders = await tryMailLogin({ provider, host: known.host, user: email, pass: password }); }
      catch (e) { return send(res, 400, { ok: false, error: e.message }); }

      const mailbox = email.toLowerCase();
      const before = (await listMailAccounts()).find((a) => a.mailbox === mailbox);
      // Connected before: its folder choice stays (those the server still has).
      const kept = before ? (before.folders || []).filter((f) => serverFolders.some((s) => s.path === f.path)) : [];
      const folders = kept.length ? kept : defaultFolders(serverFolders, provider);
      const accountId = await saveMailAccount({ provider, username: email, mailbox, host: known.host, folders, passEnc: encryptSecret(password), by });
      await setMailAccountFolders(accountId, folders, by);
      dropMailConnection(accountId);
      forgetMailDirect();
      return send(res, 200, { ...(await overview()), connected: accountId, serverFolders, missing: known.folders.filter((k) => !folders.some((f) => f.name.toLowerCase() === k.toLowerCase())) });
    }

    if (body.action === 'direct') {
      await setSetting('mail_direct', body.on ? 'on' : 'off', by);
      forgetMailDirect();
      return send(res, 200, await overview());
    }
    if (body.action === 'auto') {
      const minutes = Number(body.minutes);
      if (!AUTO.includes(minutes)) return send(res, 400, { ok: false, error: 'Pick one of the listed times.' });
      await setSetting('mail_auto_minutes', String(minutes), by);
      return send(res, 200, await overview());
    }

    if (!Number.isInteger(id) || id <= 0) return send(res, 400, { ok: false, error: 'Which mailbox?' });
    const account = await mailAccountWithSecret(id);
    if (!account) return send(res, 404, { ok: false, error: 'That mailbox is no longer connected.' });

    if (body.action === 'test' || body.action === 'folders') {
      let serverFolders;
      try { serverFolders = await listAccountFolders(account); await noteMailAccountOk(id); }
      catch (e) {
        await noteMailAccountError(id, e.message);
        // 200 with the fresh list: the row must show the problem that was just recorded.
        return send(res, 200, { ...(await overview()), testError: e.message });
      }
      if (body.action === 'folders') {
        const want = new Set((Array.isArray(body.folders) ? body.folders : []).map(String));
        const folders = serverFolders.filter((f) => want.has(f.path)).map(({ path, name }) => ({ path, name }));
        if (!folders.length) return send(res, 400, { ok: false, error: 'Tick at least one folder.' });
        await setMailAccountFolders(id, folders, by);
        dropMailConnection(id);
      }
      return send(res, 200, { ...(await overview()), tested: id, serverFolders });
    }
    if (body.action === 'enable') {
      await setMailAccountEnabled(id, !!body.enabled, by);
      dropMailConnection(id);
      forgetMailDirect();
      return send(res, 200, await overview());
    }
    if (body.action === 'remove') {
      await deleteMailAccount(id);
      dropMailConnection(id);
      forgetMailDirect();
      return send(res, 200, await overview());
    }
    return send(res, 400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    console.error('[mail/accounts]', e.message);
    return send(res, 500, { ok: false, error: /mail_accounts/.test(e.message) ? 'The mailbox tables are missing: run db:setup on this server.' : 'Could not do that.' });
  }
}
