// Order Email Finder — type or scan an order number, see the emails that carry it
// (docs/context/order-email-finder.md).
//
// A test bench for the mailbox search: what was asked for, every email found, and what our
// receipt reader makes of each one (store, order number, pairs, total). The box takes a
// handheld scanner (it types the barcode and presses Enter) and the camera, so a paper
// receipt's barcode can be tried here before the warehouse is given a screen for it.
//
// Read-only: nothing is filed, marked read or changed. Admins only.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { PH_DATETIME, estToday } from '../lib/format.js';
import { cleanScan, searchTerms, markTerm } from '../lib/orderEmailFinder.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { ORDER_EMAIL_FINDER_HELP, orderEmailFinderHelpKey, orderEmailFinderTour } from '../lib/help/orderEmailFinder.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const when = (ts) => { const d = new Date(ts); return ts && !Number.isNaN(d.getTime()) ? `${PH_DATETIME.format(d)} EST` : ''; };
const money = (n) => `$${Number(n).toFixed(2)}`;
const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(0.1, n / 1024).toFixed(1)} KB`);
const BARCODE_VS = { same: 'the same as the order number', inside: 'the order number, with more around it', different: 'NOT the order number' };
const ANY = 'any';
const keyOf = (m) => `${m.account}|${m.folder}|${m.uid}`;

export function OrderEmailFinder({ onHome, onSignOut }) {
  const [q, setQ] = useQueryParam('q', '');          // the last search, so a refresh comes back to it
  const [text, setText] = useState(q);
  // EST days, both included. They start on TODAY (EST); "Any date" stores 'any', so that choice
  // survives a refresh instead of falling back to today.
  const today = estToday();
  const [fromRaw, setFrom] = useQueryParam('from', today);
  const [toRaw, setTo] = useQueryParam('to', today);
  const from = fromRaw === ANY ? '' : fromRaw;
  const to = toRaw === ANY ? '' : toRaw;
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);            // { key, loading } | { key, email } | { key, error }
  const [showCam, setShowCam] = useState(false);
  const [scanned, setScanned] = useState('');        // what the camera read, shown as it is
  const box = useRef(null);
  const asked = useRef(0);
  const [guideShut, setGuideShut] = useState(0);     // a scan made while the "?" guide is open closes it

  async function find(raw, dates = { from, to }) {
    const term = cleanScan(raw);
    setText(term); setErr(''); setOpen(null);
    if (!searchTerms(term).length) { setRes(null); setErr('Type or scan at least 3 characters.'); return; }
    setQ(term);
    const mine = ++asked.current;
    setBusy(true);
    try {
      const r = await api.mailOrderFind(term, dates);
      if (mine === asked.current) setRes(r);
    } catch (x) {
      if (x.unauthorized) return onSignOut();
      if (mine === asked.current) { setRes(null); setErr(x.message); }
    } finally {
      if (mine === asked.current) setBusy(false);
      box.current?.select();                         // the next scan replaces this one
    }
  }
  useEffect(() => { if (q) find(q); box.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A date changed: keep it, and search again when there is something to search for.
  function pickDates(f, t) {
    setFrom(f || ANY); setTo(t || ANY);
    if (searchTerms(text).length) find(text, { from: f, to: t });
  }

  async function read(m) {
    const key = keyOf(m);
    if (open?.key === key) return setOpen(null);
    setOpen({ key, loading: true });
    try { const r = await api.mailRead(m); setOpen({ key, email: r.email }); }
    catch (x) { if (x.unauthorized) return onSignOut(); setOpen({ key, error: x.message }); }
  }

  const emails = res?.emails || [];
  const receipts = emails.filter((m) => m.receipt);
  const exact = emails.filter((m) => m.hasTerm);

  return (
    <div className="app oef-page">
      <TopBar title="Order Email Finder" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          Type an order number, or scan the barcode on a paper receipt. You get every email in our order mailboxes that carries it, and what the receipt reader finds in each one.
          Nothing is filed or marked as read. Admins only.
        </p>
        <form className="oef-row" onSubmit={(e) => { e.preventDefault(); setScanned(''); find(text); }}>
          <input ref={box} className="input oef-box" value={text} onChange={(e) => setText(e.target.value)}
            placeholder="Order number, e.g. T09000000CY7BE8" aria-label="Order number" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          <button className="btn primary" disabled={busy || cleanScan(text).length < 3}>{busy ? 'Searching…' : 'Find emails'}</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)}>{showCam ? 'Close camera' : '📷 Scan barcode'}</button>
        </form>
        <div className="oef-dates">
          <label className="oef-date"><span className="muted xs">From</span><input type="date" className="input" value={from} max={to || estToday()} onChange={(e) => pickDates(e.target.value, to)} aria-label="From date" /></label>
          <label className="oef-date"><span className="muted xs">To</span><input type="date" className="input" value={to} min={from || undefined} max={estToday()} onChange={(e) => pickDates(from, e.target.value)} aria-label="To date" /></label>
          {(from || to) && <button type="button" className="btn sm ghost" onClick={() => pickDates('', '')}>Any date</button>}
          {(from !== today || to !== today) && <button type="button" className="btn sm ghost" onClick={() => pickDates(today, today)}>Today</button>}
          <span className="muted sm">Days are EST. It starts on today; press <b>Any date</b> to search every date.</span>
        </div>
        <p className="muted sm oef-hint">A handheld scanner works in this box as it is: click the box, scan, and the search starts.</p>
        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner mode="any" onDetected={(c) => { setShowCam(false); setScanned(c); find(c); }} onClose={() => setShowCam(false)} />
          </Suspense>
        )}
        {scanned && <div className="oef-scanned">The barcode says: <b>{scanned}</b></div>}
        {err && <div className="error mt" data-testid="oef-error">{err}</div>}
      </div>

      {busy && !res && <div className="card muted" data-testid="oef-searching">Searching the mailboxes…</div>}

      {res && res.on === false && (
        <div className="card" data-testid="oef-off">
          <div className="error">No mailbox is being read by this server right now.</div>
          <p className="muted sm">Connect Gmail or Yahoo in <b>Settings → Mailboxes</b> and switch on “Read mail from this server”, then search again.</p>
        </div>
      )}

      {res && res.on !== false && (
        <div className="card" data-guide="oef-result">
          <div className="oef-summary">
            {emails.length === 0
              ? <>No email found.</>
              : <><b>{emails.length}</b> {emails.length === 1 ? 'email' : 'emails'} found · <b>{receipts.length}</b> read as a receipt{exact.length > 0 && <> · <b>{exact.length}</b> with this as its order number</>}</>}
          </div>
          {(res.from || res.to) && <div className="muted sm">Only emails {res.from && <>from <b>{res.from}</b> </>}{res.to && <>to <b>{res.to}</b> </>}(EST).</div>}
          <ul className="oef-tried">
            {(res.tried || []).map((t, i) => (
              <li key={t.term}>
                {i === 0 ? 'Searched for' : 'Then searched for the order number inside it,'} <b>{t.term}</b>: {t.found === 0 ? 'no email' : `${t.found} ${t.found === 1 ? 'email' : 'emails'}`}
              </li>
            ))}
          </ul>
          {(res.errors || []).map((x) => <div key={x.mailbox} className="error sm" data-testid="oef-mailbox-failed">{x.mailbox} could not be searched: {x.error}</div>)}
          {emails.length === 0 && (
            <p className="muted sm">
              Check the number against the receipt. A store can take a few minutes to send its email, and the search only looks in the folders ticked in Settings → Mailboxes.
              {(res.from || res.to) && <> The dates above also narrow it: press <b>Any date</b> to search everything. </>}
              If this came from a barcode, the barcode may hold a different number from the order number printed on the email.
            </p>
          )}
          <div className="oef-list">
            {emails.map((m) => {
              const key = keyOf(m);
              return (
                <div key={key} className={`oef-hit${m.hasTerm ? ' oef-exact' : ''}`}>
                  <button type="button" className="oef-hit-btn" onClick={() => read(m)} aria-expanded={open?.key === key}>
                    <span className="oef-subj">{m.subject || '(no subject)'}</span>
                    <span className="muted sm">{m.from} · {when(m.date)} · {m.mailbox} / {m.folder}</span>
                    {m.receipt ? (
                      <span className="oef-read">
                        <span className="oef-tag ok">{m.hasTerm ? 'Receipt for this order' : 'Receipt'}</span>
                        {m.store && <span>{m.store}</span>}
                        <span>Order # <b>{m.orderNumber || 'not found'}</b></span>
                        <span>{m.pairs} {m.pairs === 1 ? 'pair' : 'pairs'}</span>
                        {m.total != null && <span>Total {money(m.total)}</span>}
                      </span>
                    ) : (
                      <span className="oef-read"><span className="oef-tag">Not a receipt</span><span className="muted">{m.why}</span></span>
                    )}
                  </button>
                  {(m.barcodes || []).map((b) => (
                    <div key={b.name + b.text} className="oef-barcode">
                      The barcode in this email ({b.name}{b.format ? `, ${b.format.replace(/_/g, ' ')}` : ''}) says: <b>{b.text}</b>
                      {m.barcodeVsOrder && <span className="muted"> · {BARCODE_VS[m.barcodeVsOrder]}</span>}
                    </div>
                  ))}
                  {(m.attachments || []).length > 0 && (
                    <div className="muted sm oef-files">Attachments: {m.attachments.map((a) => `${a.name} (${kb(a.size)})`).join(' · ')}</div>
                  )}
                  {open?.key === key && (
                    open.loading ? <div className="muted sm">Opening…</div>
                      : open.error ? <div className="error sm">{open.error}</div>
                        : (
                          <pre className="oef-text">
                            {open.email.text
                              ? markTerm(open.email.text, res.searched).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))
                              : '(this email has no text)'}
                          </pre>
                        )
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {/* The "?" guide (docs/context/page-guide.md). A handheld scanner is a keyboard: a scan made while
          the guide is open is not taken, and the page says so. */}
      <PageGuide name="Order Email Finder" help={ORDER_EMAIL_FINDER_HELP} tour={orderEmailFinderTour} fallback="start" closeSignal={guideShut}
        helpKey={orderEmailFinderHelpKey({ camera: showCam, busy, error: !!err, hasRes: !!res, off: res?.on === false, mailboxFailed: (res?.errors || []).length > 0,
          emails: emails.length, dates: !!(res?.from || res?.to), open: !!open, exact: exact.length, receipts: receipts.length })}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((x) => x + 1); setErr('The guide was open, so that scan was not taken. Scan it again.'); } }} />
    </div>
  );
}
