// The mailboxes, read by our own server — no Make (docs/context/mailboxes.md).
//
// An admin connects a Gmail / Yahoo account in Settings (an address + an APP PASSWORD, which is
// stored encrypted and never sent back). From then on this file does what three Make scenarios
// did:
//   · checkMailboxes   "Check mailboxes" on Receipts: every new email → the same queue ingest-raw
//                      feeds (receipt_raw_queue), counted in the same per-folder tallies.
//   · lookupReceipt    an order / transaction number → the email → the parsed receipt
//                      (was MAKE_RECEIPT_PARSER_URL, scenario 6282792).
//   · orderEmails      every email that carries an order or tracking number, as text
//                      (was MAKE_ORDER_EMAILS_URL, scenario 7082222).
//
// Every folder is opened READ-ONLY: nothing is moved, flagged, marked read or deleted.
//
// Direct reading is ON when at least one mailbox is connected and the switch
// (app_settings.mail_direct) is not 'off'. When it is off, the Make hooks are used as before.
import { ImapFlow } from 'imapflow';
import {
  dbConfigured, getSetting, setSetting, countEnabledMailAccounts, enabledMailAccountsWithSecret,
  getMailFolderPosition, setMailFolderPosition, noteMailFolderError, noteMailAccountOk, noteMailAccountError,
  emailReceiptIdByKey, queueRawReceipt, noteSweepEmail, moveSweepOutcome, rawReceiptQueueDepth,
} from './db.js';
import { decryptSecret } from './secrets.js';
import { emailFromSource } from './mail-fetch.js';
import { rawMessageKey } from './receipt-ingest.js';
import { kickReceiptQueue } from './receipt-queue.js';
import { parseReceiptLookup } from './receipt-parser/index.js';

// `folders` are spelled the way Make sent them: the folder is part of every receipt's key, so a
// receipt Make filed must not be filed a second time under another spelling.
export const MAIL_PROVIDERS = {
  gmail: { label: 'Gmail', host: 'imap.gmail.com', folders: ['[Gmail]/All Mail', '[Gmail]/Spam'] },
  yahoo: {
    label: 'Yahoo', host: 'imap.mail.yahoo.com',
    folders: ['Inbox', 'Bulk', 'Champs Sports', 'Footlocker', 'Finishline', 'Jd sports folder', "Dick's Sporting Goods", 'Orders', 'Purchased for Supplier'],
  },
  aol: { label: 'AOL', host: 'imap.aol.com', folders: ['Inbox', 'Bulk'] },
  icloud: { label: 'iCloud', host: 'imap.mail.me.com', folders: ['INBOX', 'Junk'] },
};
const MAX_BYTES = 4 * 1024 * 1024;     // ingest-raw's limit: anything larger is not a receipt
const QUEUE_HIGH = 150;                // emails waiting to be read before the fetch pauses
const FIRST_RUN_MS = 3 * 86_400_000;   // never checked: the last 3 days
const OVERLAP_MS = 3_600_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- is direct reading on? ---------------------------------------------------------------
// Asked on every lookup, so it is remembered for a few seconds. `mailDirectOn()` is the
// remembered answer (for the synchronous "configured?" checks); `mailDirect()` asks again when
// it is stale.
let direct = { on: false, gmail: false, n: 0, at: 0 };
const TTL_MS = 10_000;
export async function mailDirect({ fresh = false } = {}) {
  if (!dbConfigured()) return direct;
  if (!fresh && Date.now() - direct.at < TTL_MS) return direct;
  try {
    const [{ n, gmail }, sw] = await Promise.all([countEnabledMailAccounts(), getSetting('mail_direct')]);
    direct = { on: n > 0 && sw !== 'off', gmail: gmail > 0 && sw !== 'off', n, at: Date.now() };
  } catch { direct = { ...direct, at: Date.now() }; /* tables not there yet: off */ }
  return direct;
}
export const mailDirectOn = () => { if (Date.now() - direct.at > TTL_MS) mailDirect().catch(() => {}); return direct.on; };
export const mailDirectGmailOn = () => { mailDirectOn(); return direct.gmail; };
export const forgetMailDirect = () => { direct.at = 0; };

// ---- connecting ---------------------------------------------------------------------------
// What the mail server said, in words an admin can act on. Never includes the password.
export function mailErrorText(e, provider) {
  const raw = String(e?.responseText || e?.message || e || '').slice(0, 300);
  if (e?.authenticationFailed || /invalid credentials|authentication failed|AUTHENTICATIONFAILED|LOGIN failed|application-specific password/i.test(raw)) {
    const hint = provider === 'gmail'
      ? 'Gmail did not accept that. Use a 16-letter APP PASSWORD (not the account’s own password), made for this exact address, with 2-Step Verification on.'
      : 'The mail server did not accept that. Use an APP PASSWORD made for this exact address, not the account’s own password.';
    return `${hint} (${raw || 'login refused'})`;
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|timeout/i.test(raw)) return `Could not reach the mail server (${raw}).`;
  return raw || 'The mail server refused the connection.';
}

function newClient({ host, user, pass }) {
  const client = new ImapFlow({
    host, port: 993, secure: true, auth: { user, pass },
    logger: false,              // its log lines carry the login exchange
    socketTimeout: 120_000,
  });
  // A dropped connection raises 'error' on the client; unhandled, that would stop the server.
  client.on('error', () => {});
  return client;
}
// The stored app password, or an error an admin can act on (a changed BUY_GC_KEY, a damaged row).
function storedPassword(account) {
  try { return decryptSecret(account.pass_enc); }
  catch { throw new Error('The saved password for this mailbox cannot be read on this server. Connect it again with a new app password (Settings → Mailboxes → New password).'); }
}
const clientFor = (account) => newClient({ host: account.host, user: account.username, pass: storedPassword(account) });

/** The folders a server has → [{ path, name, special }]. `name` is what goes in the receipt key. */
export function describeFolders(list, provider) {
  const known = MAIL_PROVIDERS[provider]?.folders || [];
  return (list || []).filter((f) => !(f.flags && f.flags.has && f.flags.has('\\Noselect'))).map((f) => {
    const special = f.specialUse || '';
    let name = known.find((k) => k.toLowerCase() === String(f.path).toLowerCase()) || f.path;
    // Gmail's own folders are named in the account's language; the key keeps Make's spelling.
    if (provider === 'gmail' && special === '\\All') name = '[Gmail]/All Mail';
    if (provider === 'gmail' && special === '\\Junk') name = '[Gmail]/Spam';
    return { path: f.path, name, special };
  });
}
/** Which of a server's folders are read when the admin has not chosen. */
export function defaultFolders(folders, provider) {
  const known = (MAIL_PROVIDERS[provider]?.folders || []).map((k) => k.toLowerCase());
  const pick = folders.filter((f) => known.includes(f.name.toLowerCase()));
  if (pick.length) return pick.map(({ path, name }) => ({ path, name }));
  return folders.filter((f) => /^inbox$/i.test(f.path) || f.special === '\\Junk').map(({ path, name }) => ({ path, name }));
}

/** Log in with what was typed and list the folders. Throws with mailErrorText on failure. */
export async function tryMailLogin({ provider, host, user, pass }) {
  const client = newClient({ host, user, pass });
  try {
    await client.connect();
    return describeFolders(await client.list(), provider);
  } catch (e) {
    throw new Error(mailErrorText(e, provider));
  } finally {
    await client.logout().catch(() => {});
  }
}
export async function listAccountFolders(account) {
  return tryMailLogin({ provider: account.provider, host: account.host, user: account.username, pass: storedPassword(account) });
}

// ---- one shared connection per mailbox, for searches --------------------------------------
// A costs run asks about 1,500 parcels in a row: logging in for each would be slow and Yahoo
// limits logins. One connection per account, one command at a time, closed when idle.
const pool = new Map();   // account id → { client, chain, timer, sig }
const IDLE_MS = 45_000;
async function withAccount(account, fn) {
  let slot = pool.get(account.id);
  const sig = `${account.host}|${account.username}|${account.pass_enc}`;
  if (slot && slot.sig !== sig) { slot.client?.logout().catch(() => {}); slot = null; }
  if (!slot) { slot = { client: null, chain: Promise.resolve(), timer: null, sig }; pool.set(account.id, slot); }
  const run = async () => {
    clearTimeout(slot.timer);
    try {
      if (!slot.client || !slot.client.usable) {
        slot.client = clientFor(account);
        await slot.client.connect();
      }
      const out = await fn(slot.client);
      noteMailAccountOk(account.id).catch(() => {});
      return out;
    } catch (e) {
      if (slot.client && !slot.client.usable) slot.client = null;
      const msg = mailErrorText(e, account.provider);
      noteMailAccountError(account.id, msg).catch(() => {});
      throw new Error(msg);
    } finally {
      slot.timer = setTimeout(() => { const c = slot.client; slot.client = null; c?.logout().catch(() => {}); }, IDLE_MS);
      slot.timer.unref?.();
    }
  };
  const p = slot.chain.then(run, run);
  slot.chain = p.catch(() => {});
  return p;
}
export function dropMailConnection(id) {
  const slot = pool.get(id);
  if (!slot) return;
  clearTimeout(slot.timer);
  slot.client?.logout().catch(() => {});
  pool.delete(id);
}

// ---- searching ----------------------------------------------------------------------------
const isGmailHost = (a) => /(^|\.)gmail\.com$/i.test(a.host) || a.provider === 'gmail';

/**
 * Every email that carries `term`, across the connected mailboxes.
 *   gmailOnly  only Gmail's All Mail (what the "order emails" scenario searched)
 *   perFolder  at most this many per folder — the newest ones
 * -> { emails: [{ account, provider, mailbox, folder, uid, subject, from, date, text, html, to, cc, … }], errors: [] }
 * `emails` are oldest first. A mailbox that cannot be reached is an entry in `errors`, and the
 * others are still searched; when NONE could be reached it throws.
 */
export async function searchMail(term, { gmailOnly = false, perFolder = 10, bodies = true, attachments = false, since = null, before = null, io = {} } = {}) {
  const q = String(term || '').trim();
  if (q.length < 3) return { emails: [], errors: [] };
  const accounts = (await (io.accounts || enabledMailAccountsWithSecret)()).filter((a) => !gmailOnly || a.provider === 'gmail');
  const run = io.withAccount || withAccount;
  const emails = [];
  const errors = [];
  await Promise.all(accounts.map(async (account) => {
    const folders = (Array.isArray(account.folders) ? account.folders : []).filter((f) => !gmailOnly || f.name === '[Gmail]/All Mail');
    try {
      await run(account, async (client) => {
        for (const f of folders) {
          const lock = await client.getMailboxLock(f.path, { readOnly: true });
          try {
            // Gmail: its own search, the exact phrase (what Make asked). Others: IMAP TEXT.
            // `since` / `before` (Dates) narrow it. Gmail takes the exact second; IMAP's SINCE / BEFORE
            // are whole days by the mail server's own clock, so those are asked a day wide each side
            // and the caller keeps the exact window.
            const DAY = 86_400_000;
            const secs = (d) => Math.floor(d.getTime() / 1000);
            const query = isGmailHost(account)
              ? { gmraw: `"${q.replace(/"/g, '')}"${since ? ` after:${secs(since) - 1}` : ''}${before ? ` before:${secs(before)}` : ''}` }
              : { text: q, ...(since ? { since: new Date(since.getTime() - DAY) } : {}), ...(before ? { before: new Date(before.getTime() + DAY) } : {}) };
            const uids = ((await client.search(query, { uid: true })) || []).sort((a, b) => a - b).slice(-perFolder);
            for (const uid of uids) {
              const msg = await client.fetchOne(String(uid), bodies ? { source: { maxLength: MAX_BYTES }, size: true, internalDate: true } : { envelope: true, internalDate: true }, { uid: true });
              if (!msg) continue;
              const base = { account: account.id, provider: account.provider, mailbox: account.mailbox, folder: f.name, uid };
              if (!bodies) {
                const env = msg.envelope || {};
                const who = (env.from || [])[0];
                emails.push({ ...base, subject: env.subject || '', from: who ? `${who.name ? `${who.name} ` : ''}<${who.address || ''}>` : '', date: (env.date || msg.internalDate) ? new Date(env.date || msg.internalDate).toISOString() : '' });
              } else if (msg.source) {
                emails.push({ ...base, ...(await emailFromSource(msg.source, { mailbox: account.mailbox, folder: f.name, fallbackDate: msg.internalDate, attachments })) });
              }
            }
          } finally { lock.release(); }
        }
      });
    } catch (e) { errors.push({ mailbox: account.mailbox, error: e.message }); }
  }));
  if (accounts.length && errors.length === accounts.length) throw new Error(errors.map((x) => `${x.mailbox}: ${x.error}`).join(' · ').slice(0, 600));
  emails.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { emails, errors };
}

/** One email, whole, for the admin's search box. */
export async function readMail(accountId, folderName, uid) {
  const account = (await enabledMailAccountsWithSecret()).find((a) => a.id === Number(accountId));
  const f = account && (account.folders || []).find((x) => x.name === folderName);
  if (!f) return null;
  return withAccount(account, async (client) => {
    const lock = await client.getMailboxLock(f.path, { readOnly: true });
    try {
      const msg = await client.fetchOne(String(Number(uid)), { source: { maxLength: MAX_BYTES }, internalDate: true }, { uid: true });
      if (!msg?.source) return null;
      return emailFromSource(msg.source, { mailbox: account.mailbox, folder: f.name, fallbackDate: msg.internalDate });
    } finally { lock.release(); }
  });
}

/**
 * An order / transaction number → the receipt, in the shape the Make scenario 6282792 answered
 * (`payload`), so every reader of that answer is unchanged.
 * -> { found: false } | { found: true, payload }
 */
export async function lookupReceipt(tid, { since = null, before = null, io = {} } = {}) {
  const search = io.search || searchMail;
  // A date window (buying requests: from the day the request was opened) makes the search quicker,
  // above all on Yahoo, where every folder is searched by its text. It only ever NARROWS the first
  // try: nothing inside it → every date is searched, as before, and the answer says so (`widened`).
  const windowed = !!(since || before);
  let emails = [];
  if (windowed) {
    const r = await search(tid, { perFolder: 5, ...(since ? { since } : {}), ...(before ? { before } : {}) });
    // Exact, by the email's own date: a mail server's day filter is whole days on its own clock.
    emails = r.emails.filter((e) => {
      const t = Date.parse(e.date);
      return !Number.isNaN(t) && (!since || t >= since.getTime()) && (!before || t < before.getTime());
    });
  }
  let widened = false;
  if (!emails.length) {
    ({ emails } = await search(tid, { perFolder: 5 }));
    widened = windowed && emails.length > 0;
  }
  if (!emails.length) return { found: false };
  // Newest first: among emails that read equally well, the parser keeps the first.
  const hits = [...emails].reverse();
  // Every hit goes in as a "y_list" entry — the parser's name for "emails found elsewhere" —
  // because that list is what it takes any number of. It picks the one with the most pairs.
  const out = await (io.parse || parseReceiptLookup)({
    tid,
    y_list: hits.map((e) => ({ folder: e.folder, subject: e.subject, from: e.from, date: e.date, text: e.text, html: e.html })),
  });
  let payload = null;
  try { payload = JSON.parse(out?.body || 'null'); } catch { /* not an answer */ }
  if (!payload || payload.ok !== true) {
    if (payload?.error === 'not_found') return { found: false };
    throw new Error('the receipt could not be read');
  }
  // Which mailbox the chosen email was in ('gmail' / 'yahoo', as the scenario said it).
  const chosen = hits.find((e) => e.folder === payload.email?.folder && e.subject === payload.email?.subject && e.date === payload.email?.date) || hits[0];
  payload.mailbox = chosen.provider;
  return { found: true, payload, ...(widened ? { widened: true } : {}) };
}

/** Every email carrying an order or tracking number → [{ subject, from, date, text }], oldest first. */
export async function orderEmails(term, { io = {} } = {}) {
  const { emails } = await (io.search || searchMail)(term, { gmailOnly: true, perFolder: 60 });
  return emails.map((e) => ({ subject: e.subject, from: e.from, date: e.date, text: e.text }));
}
// The same list in the text the Make scenario answered with, for the reader that splits it.
export const ORDER_EMAIL_SEP = '@@SBM-EMAIL-END@@';
export const joinOrderEmails = (emails) => emails
  .map((e) => `@@SUBJECT@@ ${String(e.subject || '').replace(/\s+/g, ' ')}\n@@FROM@@ ${String(e.from || '').replace(/\s+/g, ' ')}\n@@DATE@@ ${e.date || ''}\n@@TEXT@@\n${e.text || ''}`)
  .join(`\n${ORDER_EMAIL_SEP}\n`);

// ---- "Check mailboxes": every new email → the receipt queue ---------------------------------
let state = { running: false };
export const mailCheckState = () => state;

// Exported for the tests, which hand it a stand-in for the IMAP client.
export async function checkFolder(client, account, f, { since, runAt, firstSince, progress, io = {} }) {
  const x = {
    position: getMailFolderPosition, setPosition: setMailFolderPosition, filed: emailReceiptIdByKey, queue: queueRawReceipt,
    count: noteSweepEmail, recount: moveSweepOutcome, depth: rawReceiptQueueDepth, kick: kickReceiptQueue, ...io,
  };
  const lock = await client.getMailboxLock(f.path, { readOnly: true });
  try {
    const uidvalidity = Number(client.mailbox.uidValidity);
    const uidNext = Number(client.mailbox.uidNext) || 1;
    const pos = await x.position(account.id, f.name);
    const known = pos && pos.uidvalidity === uidvalidity ? pos.lastUid : null;
    let uids;
    if (since || known === null) {
      // A catch-up from a date — or a folder never read (or rebuilt, so its numbers mean nothing
      // now): everything since that day. IMAP's SINCE is by whole day, which is the safe side.
      uids = (await client.search({ since: since || firstSince }, { uid: true })) || [];
    } else {
      // "N:*" always answers with the newest message even when N is past it — hence the filter.
      uids = ((await client.search({ uid: `${known + 1}:*` }, { uid: true })) || []).filter((u) => u > known);
    }
    uids.sort((a, b) => a - b);
    const tally = { waiting: uids.length, read: 0, queued: 0 };
    progress.folders[`${account.mailbox} ${f.name}`] = tally;
    const where = { mailbox: account.mailbox, folder: f.name, runAt };

    for (const uid of uids) {
      let date = null;
      try {
        // The header first: an email already filed is not downloaded again.
        const head = await client.fetchOne(String(uid), { envelope: true, size: true, internalDate: true }, { uid: true });
        if (!head) { tally.waiting -= 1; continue; }
        date = head.envelope?.date || head.internalDate || null;
        const dateIso = date ? new Date(date).toISOString() : '';
        const count = (outcome, empty = false) => x.count({ ...where, date: dateIso, outcome, empty });
        const earlyKey = head.envelope?.messageId ? rawMessageKey({ mailbox: account.mailbox, folder: f.name, message_id: head.envelope.messageId }) : null;
        if (earlyKey && (await x.filed(earlyKey))) await count('duplicate');
        else if ((head.size || 0) > MAX_BYTES) await count('skipped:too_big');
        else {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!msg?.source) throw new Error('The server returned no message body');
          const email = await emailFromSource(msg.source, { mailbox: account.mailbox, folder: f.name, fallbackDate: head.internalDate });
          const key = rawMessageKey(email);
          if (await x.filed(key)) await count('duplicate');
          else {
            await count('queued', !email.text.trim() && !email.html.trim());
            if (await x.queue({ messageKey: key, email, runAt })) { tally.queued += 1; x.kick(); } else await x.recount({ ...where, to: 'duplicate' });
          }
        }
      } catch (e) {
        if (!client.usable) throw e;   // the connection is gone: the position stays, the next check re-reads
        await x.count({ ...where, date: date ? new Date(date).toISOString() : '', outcome: 'error', empty: false }).catch(() => {});
      }
      // After EVERY message: a restart mid-folder carries on at the next one.
      await x.setPosition({ accountId: account.id, folder: f.name, uidvalidity, lastUid: uid, added: 1 });
      tally.read += 1; tally.waiting -= 1; progress.read += 1;
      // The readers parse two at a time, with slow lookups: do not bury them.
      if (tally.queued % 25 === 0 && tally.queued) while ((await x.depth()) > QUEUE_HIGH) await sleep(3000);
    }
    // Nothing new: still say the folder was looked at (and remember where it ends).
    if (!uids.length) await x.setPosition({ accountId: account.id, folder: f.name, uidvalidity, lastUid: known === null ? uidNext - 1 : known });
  } finally {
    lock.release();
  }
}

async function runCheck({ by, since, runAt, firstSince }) {
  const progress = { running: true, by, startedAt: runAt, read: 0, folders: {}, at: null, errors: [] };
  state = progress;
  try {
    for (const account of await enabledMailAccountsWithSecret()) {
      let client = null;
      try {
        client = clientFor(account);   // inside the try: a password that cannot be decrypted is this mailbox's error
        await client.connect();
        for (const f of Array.isArray(account.folders) ? account.folders : []) {
          progress.at = `${account.mailbox} ${f.name}`;
          try {
            await checkFolder(client, account, f, { since, runAt, firstSince, progress });
          } catch (e) {
            const msg = String(e?.responseText || e?.message || e).slice(0, 300);
            progress.errors.push(`${account.mailbox} ${f.name}: ${msg}`);
            await noteMailFolderError({ accountId: account.id, folder: f.name, error: msg }).catch(() => {});
            if (!client.usable) throw e;
          }
        }
        await noteMailAccountOk(account.id).catch(() => {});
      } catch (e) {
        const msg = mailErrorText(e, account.provider);
        progress.errors.push(`${account.mailbox}: ${msg}`);
        console.error('[mailboxes]', account.mailbox, msg);
        await noteMailAccountError(account.id, msg).catch(() => {});
      } finally {
        await client?.logout().catch(() => {});
      }
    }
  } finally {
    progress.running = false;
    progress.at = null;
    progress.finishedAt = new Date().toISOString();
    // The page re-reads on app_settings: say the check is over (and what went wrong, if anything).
    setSetting('mail_check_done', JSON.stringify({ at: progress.finishedAt, run: runAt, read: progress.read, errors: progress.errors.slice(0, 10) }), by).catch(() => {});
  }
}

/**
 * Start a check in the background. `since` (a Date) = a catch-up from that day; without it,
 * each folder carries on after the last email it read.
 * -> { started: true, at, since } | { started: false, why }
 */
export async function startMailCheck({ by = '', since = null } = {}) {
  if (state.running) return { started: false, why: `${state.by || 'Someone'} started a check that is still reading.` };
  // Claimed BEFORE the first await: two presses in the same moment must not both start a run.
  state = { running: true, by, startedAt: new Date().toISOString(), read: 0, folders: {}, errors: [] };
  try { return await beginCheck({ by, since }); }
  catch (e) { state = { running: false }; throw e; }
}
async function beginCheck({ by, since }) {
  let last = null;
  try { last = JSON.parse((await getSetting('receipt_sweep_last')) || 'null'); } catch { /* never */ }
  // A folder read for the first time starts where the last check (Make's, usually) left off.
  const firstSince = new Date(last?.at ? Date.parse(last.at) - OVERLAP_MS : Date.now() - FIRST_RUN_MS);
  const at = new Date().toISOString();
  const shown = (since || firstSince).toISOString();
  await setSetting('receipt_sweep_last', JSON.stringify({ at, since: since ? shown : (last?.via === 'direct' ? last.at : shown), by, via: 'direct' }), by);
  runCheck({ by, since, runAt: at, firstSince }).catch((e) => console.error('[mailboxes] check', e.message));
  return { started: true, at, since: since ? shown : null };
}

// ---- the optional automatic check -----------------------------------------------------------
let workerOn = false;
export function startMailboxWorker() {
  if (workerOn || !dbConfigured()) return;
  workerOn = true;
  const tick = async () => {
    try {
      const minutes = Number(await getSetting('mail_auto_minutes')) || 0;
      if (!minutes || state.running || !(await mailDirect()).on) return;
      const last = JSON.parse((await getSetting('receipt_sweep_last')) || 'null');
      if (last?.at && Date.now() - Date.parse(last.at) < minutes * 60_000) return;
      await startMailCheck({ by: 'Automatic check' });
    } catch (e) { console.warn('[mailboxes] auto:', e.message); }
  };
  setInterval(tick, 60_000).unref?.();
  console.log('[mailboxes] worker on');
}
