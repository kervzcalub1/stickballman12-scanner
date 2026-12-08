// Settings → Mailboxes: connect the Gmail / Yahoo accounts our own server reads, so receipts are
// fetched and found without Make (docs/context/mailboxes.md, api/mail/accounts.js). Admins only.
//
// What is typed here is an APP PASSWORD — a second password Google / Yahoo make for one app. It
// is checked by logging in, stored encrypted on the server, and never shown again. The guides
// below are the two providers' own steps, with links that open the exact page.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { PH_DATETIME } from '../lib/format.js';

const when = (ts) => (ts ? `${PH_DATETIME.format(new Date(ts))} EST` : '');
const APP_NAME = 'Stickballman12 inventory';

// `authuser` opens Google's page for THAT address when several accounts are signed in.
const googleUrl = (path, email) => `https://myaccount.google.com/${path}${email ? `?authuser=${encodeURIComponent(email)}` : ''}`;

function Guide({ provider, email }) {
  const ext = { target: '_blank', rel: 'noopener noreferrer' };
  if (provider === 'gmail') {
    return (
      <div className="mbx-guide">
        <div className="mbx-guide-h">Gmail — where to get the app password (about 2 minutes)</div>
        <ol>
          <li>Be signed in to the mailbox in this browser.</li>
          <li>
            2-Step Verification must be on for that account.{' '}
            <a className="btn xs" href={googleUrl('security', email)} {...ext}>Open Google security ↗</a>{' '}
            → <b>2-Step Verification</b>. Skip this if it is already on.
          </li>
          <li>
            <a className="btn xs primary" href={googleUrl('apppasswords', email)} {...ext}>Open App passwords ↗</a>{' '}
            Type a name (for example <b>{APP_NAME}</b>) and press <b>Create</b>.
          </li>
          <li>Google shows <b>16 letters, once</b>. Copy them, paste them in “App password” here, and press <b>Connect</b>.</li>
        </ol>
        <ul className="mbx-notes">
          <li>If Google says the setting is not available: 2-Step Verification is off, or — on a company (Workspace) address — the Google admin has not allowed it.</li>
          <li>Workspace only: IMAP must be on in the{' '}
            <a href="https://admin.google.com/ac/apps/gmail/enduseraccess" {...ext}>Admin console → Gmail → End User Access</a> (“Enable IMAP access for all users”). Personal Gmail has it on always.</li>
          <li>Changing the Google account’s password cancels its app passwords. Make a new one and connect again.</li>
          <li>To cancel ours later: the same App passwords page → <b>Remove</b>.</li>
        </ul>
        <div className="muted sm">Google’s own page: <a href="https://support.google.com/accounts/answer/185833" {...ext}>Sign in with app passwords ↗</a></div>
      </div>
    );
  }
  if (provider === 'yahoo' || provider === 'aol') {
    const yahoo = provider === 'yahoo';
    return (
      <div className="mbx-guide">
        <div className="mbx-guide-h">{yahoo ? 'Yahoo' : 'AOL'} — where to get the app password (about 2 minutes)</div>
        <ol>
          <li>Be signed in to the mailbox in this browser (a normal window, not Incognito).</li>
          <li>
            <a className="btn xs primary" href={yahoo ? 'https://login.yahoo.com/account/security' : 'https://login.aol.com/account/security'} {...ext}>Open Account Security ↗</a>
          </li>
          <li>Under <b>External connections</b> press <b>Create app password</b>.</li>
          <li>Type a name (for example <b>{APP_NAME}</b>) and press <b>Generate password</b>.</li>
          <li>Copy the password, paste it in “App password” here, press <b>Connect</b>, then <b>Done</b> on {yahoo ? 'Yahoo' : 'AOL'}.</li>
        </ol>
        <ul className="mbx-notes">
          <li>No “Create app password” there? {yahoo ? 'Yahoo' : 'AOL'} only shows it in a browser that has been signed in to the account for a few days. Use the computer that normally opens this mailbox.</li>
          <li>This password keeps working when the account’s own password changes. To cancel it: the same page → app passwords → <b>Delete</b>.</li>
        </ul>
        {yahoo && <div className="muted sm">Yahoo’s own page: <a href="https://help.yahoo.com/kb/SLN15241.html" {...ext}>Generate and manage third-party app passwords ↗</a></div>}
      </div>
    );
  }
  return (
    <div className="mbx-guide">
      <div className="mbx-guide-h">iCloud — where to get the app password</div>
      <ol>
        <li><a className="btn xs primary" href="https://account.apple.com/account/manage" {...ext}>Open Apple Account ↗</a> → <b>Sign-In and Security</b> → <b>App-Specific Passwords</b>.</li>
        <li>Create one named <b>{APP_NAME}</b>, copy it, paste it here.</li>
      </ol>
    </div>
  );
}

function Search({ onSignOut }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);   // { key, email } | { key, loading }
  async function run(e) {
    e.preventDefault();
    setBusy(true); setErr(''); setOpen(null);
    try { setRes(await api.mailSearch(q.trim())); }
    catch (x) { if (x.unauthorized) return onSignOut(); setErr(x.message); setRes(null); }
    finally { setBusy(false); }
  }
  async function read(m) {
    const key = `${m.account}|${m.folder}|${m.uid}`;
    if (open?.key === key) return setOpen(null);
    setOpen({ key, loading: true });
    try { const r = await api.mailRead(m); setOpen({ key, email: r.email }); }
    catch (x) { if (x.unauthorized) return onSignOut(); setOpen({ key, error: x.message }); }
  }
  return (
    <div className="mbx-block">
      <div className="mbx-sub">Search the mailboxes</div>
      <p className="muted sm">An order number, a tracking number, a store, any words. Looks in every connected folder; nothing is marked as read. Admins only.</p>
      <form className="mbx-row" onSubmit={run}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. T09000000CY7BE8" aria-label="Search the mailboxes" />
        <button className="btn sm primary" disabled={busy || q.trim().length < 3}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      {err && <div className="error sm mbx-msg">{err}</div>}
      {res && (
        <div className="mbx-results">
          {(res.errors || []).map((x) => <div key={x.mailbox} className="error sm">{x.mailbox}: {x.error}</div>)}
          {!res.emails.length && <div className="muted sm">No email with that in the connected folders.</div>}
          {res.emails.map((m) => {
            const key = `${m.account}|${m.folder}|${m.uid}`;
            return (
              <div key={key} className="mbx-hit">
                <button type="button" className="mbx-hit-btn" onClick={() => read(m)} aria-expanded={open?.key === key}>
                  <span className="mbx-hit-subj">{m.subject || '(no subject)'}</span>
                  <span className="muted sm">{m.from} · {when(m.date)} · {m.mailbox} / {m.folder}</span>
                </button>
                {open?.key === key && (
                  open.loading ? <div className="muted sm">Opening…</div>
                    : open.error ? <div className="error sm">{open.error}</div>
                      : <pre className="mbx-text">{open.email.text || '(this email has no text)'}</pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MailboxSettings({ onSignOut }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');             // which action is running
  const [form, setForm] = useState({ provider: 'gmail', email: '', password: '' });
  const [picker, setPicker] = useState(null);       // { id, serverFolders, chosen:Set }
  const [removing, setRemoving] = useState(null);

  // The card is tall: whatever an action answers must be seen from wherever the button was.
  const note = useRef(null);
  useEffect(() => { if (err || msg) note.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [err, msg]);
  const fail = (x) => { if (x.unauthorized) return onSignOut(); setErr(x.message); };
  useEffect(() => { api.mailAccounts().then(setData).catch(fail); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(body, key, after) {
    setBusy(key); setErr(''); setMsg('');
    try {
      const r = await api.mailAccountAction(body);
      setData(r);
      if (r.testError) return setErr(r.testError);
      after?.(r);
    } catch (x) { fail(x); }
    finally { setBusy(''); }
  }
  const openPicker = (id, r) => {
    const acct = r.accounts.find((a) => a.id === id);
    setPicker({ id, serverFolders: r.serverFolders || [], chosen: new Set((acct?.folders || []).map((f) => f.path)) });
  };
  function connect(e) {
    e.preventDefault();
    act({ action: 'connect', ...form }, 'connect', (r) => {
      const acct = r.accounts.find((a) => a.id === r.connected);
      setMsg(`Connected ${acct?.mailbox}. Reading ${acct?.folders.length} folder${acct?.folders.length === 1 ? '' : 's'}: ${(acct?.folders || []).map((f) => f.name).join(', ')}.`
        + (r.missing?.length ? ` Not found in this mailbox: ${r.missing.join(', ')}.` : ''));
      setForm((f) => ({ ...f, email: '', password: '' }));
      openPicker(r.connected, r);
    });
  }

  if (!data) return <div className="card settings-card mbx-card"><h3 className="settings-h">Mailboxes</h3>{err ? <div className="error">{err}</div> : <p className="muted sm">Loading…</p>}</div>;
  const accounts = data.accounts || [];
  const live = accounts.filter((a) => a.enabled);
  const hasGmail = live.some((a) => a.provider === 'gmail');
  const hasYahoo = live.some((a) => a.provider === 'yahoo');

  return (
    <div className="card settings-card mbx-card">
      <h3 className="settings-h">Mailboxes (Gmail · Yahoo)</h3>
      <p className="muted sm">
        Connect the order mailboxes here and this server reads them itself: <b>Check mailboxes</b> on Receipts,
        finding a receipt by its order number, and the tracking / cost emails — without Make. It only reads:
        nothing is moved, deleted or marked as read.
      </p>
      {!data.canStore && <div className="notice mbx-msg">This server has no encryption key yet (BUY_GC_KEY), so a password cannot be stored safely. Tell the developer before connecting.</div>}
      <div ref={note}>
        {err && <div className="error mbx-msg" role="alert">{err}</div>}
        {msg && <div className="ok mbx-msg" role="status">{msg}</div>}
      </div>

      {accounts.length > 0 && (
        <div className="mbx-list">
          {accounts.map((a) => (
            <div key={a.id} className="mbx-acct">
              <div className="mbx-acct-top">
                <div>
                  <b>{a.mailbox}</b> <span className="muted sm">{(data.providers.find((p) => p.key === a.provider) || {}).label}</span>
                  <div className="sm">
                    {!a.enabled ? <span className="muted">Paused — not read</span>
                      : a.last_error ? <span className="error sm">Problem ({when(a.last_error_at)}): {a.last_error}</span>
                        : <span className="ok sm">✓ Connected{a.last_ok_at ? ` · last reached ${when(a.last_ok_at)}` : ''}</span>}
                  </div>
                  <div className="muted sm">{a.folders.length} folder{a.folders.length === 1 ? '' : 's'}: {a.folders.map((f) => f.name).join(', ') || 'none'}</div>
                  {(a.positions || []).filter((p) => p.error).map((p) => <div key={p.folder} className="error sm">{p.folder}: {p.error}</div>)}
                </div>
                <div className="mbx-acct-btns">
                  <button type="button" className="btn xs" disabled={!!busy} onClick={() => act({ action: 'test', id: a.id }, `test${a.id}`, (r) => { setMsg(`${a.mailbox} answered: the login works.`); openPicker(a.id, r); })}>
                    {busy === `test${a.id}` ? 'Testing…' : 'Test · folders'}
                  </button>
                  <button type="button" className="btn xs" disabled={!!busy} onClick={() => { setForm({ provider: a.provider, email: a.username, password: '' }); setMsg(''); document.getElementById('mbx-pass')?.focus(); }}>New password</button>
                  <button type="button" className="btn xs" disabled={!!busy} onClick={() => act({ action: 'enable', id: a.id, enabled: !a.enabled }, `en${a.id}`)}>{a.enabled ? 'Pause' : 'Resume'}</button>
                  {removing === a.id ? (
                    <>
                      <button type="button" className="btn xs danger" disabled={!!busy} onClick={() => act({ action: 'remove', id: a.id }, `rm${a.id}`, () => { setRemoving(null); setPicker(null); })}>Yes, disconnect</button>
                      <button type="button" className="btn xs ghost" onClick={() => setRemoving(null)}>Keep</button>
                    </>
                  ) : <button type="button" className="btn xs danger" disabled={!!busy} onClick={() => setRemoving(a.id)}>Disconnect</button>}
                </div>
              </div>
              {picker?.id === a.id && (
                <div className="mbx-picker">
                  <div className="mbx-sub">Folders to read in {a.mailbox}</div>
                  <p className="muted sm">Tick every folder a receipt can land in — the spam folder too. Gmail’s “All Mail” already covers every label except Spam.</p>
                  <div className="mbx-folders">
                    {picker.serverFolders.map((f) => (
                      <label key={f.path} className="mbx-folder">
                        <input type="checkbox" checked={picker.chosen.has(f.path)}
                          onChange={(e) => setPicker((p) => { const chosen = new Set(p.chosen); if (e.target.checked) chosen.add(f.path); else chosen.delete(f.path); return { ...p, chosen }; })} />
                        <span>{f.name}{f.special === '\\Junk' && !/spam/i.test(f.name) ? ' (spam)' : ''}</span>
                      </label>
                    ))}
                  </div>
                  <div className="settings-actions">
                    <button type="button" className="btn sm primary" disabled={!!busy || !picker.chosen.size}
                      onClick={() => act({ action: 'folders', id: a.id, folders: [...picker.chosen] }, `f${a.id}`, () => { setPicker(null); setMsg('Folders saved.'); })}>
                      {busy === `f${a.id}` ? 'Saving…' : 'Save folders'}
                    </button>
                    <button type="button" className="btn sm ghost" onClick={() => setPicker(null)}>Close</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mbx-block">
        <div className="mbx-sub">{accounts.length ? 'Connect another mailbox' : 'Connect a mailbox'}</div>
        <form className="settings-form mbx-form" onSubmit={connect} autoComplete="off">
          <div className="mbx-prov" role="group" aria-label="Mail provider">
            {data.providers.map((p) => (
              <button type="button" key={p.key} className={`btn sm ${form.provider === p.key ? 'primary' : 'ghost'}`} aria-pressed={form.provider === p.key}
                onClick={() => setForm((f) => ({ ...f, provider: p.key }))}>{p.label}</button>
            ))}
          </div>
          <label className="settings-field"><span>Mailbox address</span>
            <input type="email" inputMode="email" autoComplete="off" value={form.email} placeholder={{ gmail: 'orders@yourcompany.com', yahoo: 'name@yahoo.com', aol: 'name@aol.com', icloud: 'name@icloud.com' }[form.provider]}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </label>
          <label className="settings-field"><span>App password</span>
            <input id="mbx-pass" type="password" autoComplete="new-password" value={form.password} placeholder="16 letters — see the steps below"
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
          </label>
          <div className="settings-actions">
            <button className="btn primary" disabled={!!busy || !data.canStore || !form.email.trim() || form.password.replace(/\s/g, '').length < 8}>
              {busy === 'connect' ? 'Signing in to the mailbox…' : 'Connect'}
            </button>
            <span className="muted sm">We sign in once to check it, then store it encrypted.</span>
          </div>
        </form>
        <Guide provider={form.provider} email={form.email.trim()} />
        <p className="muted sm mbx-msg">
          Why not a one-tap “Sign in with Google” button? Google only allows that for mail-reading apps it has reviewed, and Yahoo does not offer it at all.
          An app password is the way both of them support — the buttons above open the exact page in the account you are already signed in to.
        </p>
      </div>

      <div className="mbx-block">
        <div className="mbx-sub">How mail is read</div>
        <label className="mbx-switch">
          <input type="checkbox" checked={data.direct} disabled={!!busy} onChange={(e) => act({ action: 'direct', on: e.target.checked }, 'direct')} />
          <span><b>Read mail from this server (no Make)</b><br />
            <span className="muted sm">
              {!live.length ? 'Starts working once a mailbox is connected. Until then Make is used as before.'
                : data.direct ? 'On. Make is not called for mail.' : 'Off. Make is used as before; the connected mailboxes are not read.'}
            </span>
          </span>
        </label>
        {data.direct && live.length > 0 && (!hasGmail || !hasYahoo) && (
          <div className="notice mbx-msg">
            Only {hasGmail ? 'Gmail' : hasYahoo ? 'Yahoo' : 'part of the mail'} is connected. While this switch is on, Make is not asked at all, so
            {hasGmail ? ' the Yahoo mailbox is not read' : ' the Gmail mailbox is not read, and tracking / cost emails (Gmail only) fall back to Make'} until it is connected too.
          </div>
        )}
        <label className="settings-field mbx-auto"><span>Check for new mail</span>
          <select value={data.autoMinutes} disabled={!!busy} onChange={(e) => act({ action: 'auto', minutes: Number(e.target.value) }, 'auto')}>
            <option value={0}>Only when someone presses “Check mailboxes”</option>
            <option value={15}>Automatically, every 15 minutes</option>
            <option value={30}>Automatically, every 30 minutes</option>
            <option value={60}>Automatically, every hour</option>
          </select>
        </label>
      </div>

      {live.length > 0 && <Search onSignOut={onSignOut} />}
    </div>
  );
}
