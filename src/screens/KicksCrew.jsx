// KicksCrew (docs/context/kickscrew.md) — /kickscrew (admin), /ph/kickscrew (PH).
// Every Shopify shoe + size against our KicksCrew listings, one status each. The server keeps
// the copies (KicksCrew every 30 min on the live server, Shopify by its own sync); this page
// reads them. Tabs are views of the same lines:
//   Needs attention · Oversell check · Not on KicksCrew (pick → preview → send) · Catalogue gaps · Everything
// The rules live in src/lib/kicksCrew.js. Only "Send to KicksCrew" writes anything, and the
// server plans that again from its own data.
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, tokenUid } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { PH_DATETIME } from '../lib/format.js';
import { hasPriv } from '../lib/constants.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { kicksCrewHelp, kicksCrewHelpKey, kicksCrewTour } from '../lib/help/kickscrew.js';
import { KC_STATUS, KC_ORDER, KC_PROBLEMS, kcSendFailure, kcSendResultOk, kcSendStore, kcCodeOk, kcSizeOk, kcTitleWithCode } from '../lib/kicksCrew.js';

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const when = (iso) => (iso ? `${PH_DATETIME.format(new Date(iso))} EST` : '—');
const money = (n) => (n == null ? '—' : `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const RUNNING_STALE_MS = 10 * 60 * 1000;
const PAGE = 300;
// Lines whose KicksCrew count can be corrected (api/_lib/kickscrew-qty.js KC_QTY_STATUSES).
const QTY_STATUSES = ['oversell', 'under', 'only_kc'];

const TABS = [
  ['attention', 'Needs attention', KC_PROBLEMS],
  ['oversell', 'Oversell check', ['oversell', 'only_kc', 'two_codes', 'name_match']],
  ['missing', 'Not on KicksCrew', ['not_listed']],
  ['catalogue', 'Catalogue gaps', ['size_not_in_catalog', 'not_in_catalog', 'unchecked', 'no_style']],
  ['all', 'Everything', KC_ORDER],
];
const TAB_HELP = {
  attention: 'Everything that differs between Shopify and KicksCrew and can be acted on.',
  oversell: 'Sizes where KicksCrew offers more pairs than Shopify has, or where the Shopify side is not confirmed. “Matched by name” lines are probably fine — put the style code in the Shopify title to confirm them.',
  missing: 'In stock on Shopify and confirmed by KicksCrew’s catalogue in that size, but not listed. Tick sizes and press Preview to see exactly what would be listed.',
  catalogue: 'In stock on Shopify but KicksCrew cannot take it as it is: they do not carry the shoe or the size, or we could not read a style code.',
  all: 'Every line, including the ones that match.',
};

function csvOf(rows) {
  const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Status', 'Shoe', 'Style code', 'Size', 'Shopify SKU', 'Shopify qty', 'KicksCrew qty', 'Over by', 'Shopify price', 'KicksCrew price', 'Lowest on KicksCrew'];
  const body = rows.map((r) => [KC_STATUS[r.status]?.label || r.status, r.title, r.style, r.size, r.sku, r.shop_qty, r.kc_qty, r.over_by || '',
    r.shop_price ?? '', r.kc_price ?? '', r.kc_lowest == null ? '' : r.kc_lowest ? 'yes' : 'no']);
  return [head, ...body].map((l) => l.map(esc).join(',')).join('\n');
}

// The send in flight and its outcome live OUTSIDE the component, for as long as this browser
// tab keeps the app loaded (`kcSendStore`, src/lib/kicksCrew.js). Leaving the page (← Home)
// and coming back makes a new KicksCrew instance; with the state inside it, the new one would
// know nothing of a send whose answer is still out.
const sendStore = kcSendStore();

export function KicksCrew({ user, onHome, onSignOut }) {
  const [tab, setTab] = useQueryParam('tab', 'attention');
  const [status, setStatus] = useQueryParam('status', '');
  const [q, setQ] = useQueryParam('q', '');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [pct, setPct] = useState('100');
  const [plan, setPlan] = useState(null);     // the preview (the server's dry run: nothing sent)
  // A preview that could not be made: its OWN line, not `err` — every background re-read clears
  // `err`, and the reason would be gone before it was read.
  const [planErr, setPlanErr] = useState('');
  const [fix, setFix] = useState(null);       // the line whose style code / size is being corrected
  const [fixNote, setFixNote] = useState('');
  const [count, setCount] = useState(null);   // the line whose KicksCrew count is being corrected
  // A send that was REFUSED: kept apart from `err`, which every background re-read clears —
  // this stays on screen until it is dismissed or another preview / send is started.
  // A send in flight — its OWN flag, not `busy` (which Re-read and Preview also set, and
  // would hand the Send button back while the first send's answer is still out). While it is
  // true nothing on the page can start another send, a preview or a re-read.
  // All three are read from the store above, so they outlive this instance.
  const sent = useSyncExternalStore(sendStore.subscribe, sendStore.get);
  const me = tokenUid();                                    // the ACCOUNT (the token's uid), not the username
  const sending = sent.sending;
  const { result, sendErr } = sendStore.of(me);             // this account's own last outcome
  const isSending = () => sendStore.get().sending;
  const [limit, setLimit] = useState(PAGE);
  const canSend = ['admin', 'superadmin'].includes(user?.role) || hasPriv(user, 'connect_integrations');

  // Only the answer to the NEWEST read is shown: a slow older one arriving late would put
  // back a size the newer one had already taken off the list.
  const loadSeq = useRef(0);
  async function load() {
    const seq = ++loadSeq.current;
    try { const d = await api.kcListings(); if (seq === loadSeq.current) { setData(d); setErr(''); } }
    catch (e) { if (e.unauthorized) onSignOut(); else if (seq === loadSeq.current) setErr(e.message); }
  }
  // On opening the page, and again when a send ENDS — also one started before this instance existed.
  useEffect(() => { if (!sending || !loadSeq.current) load(); }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['app_settings', 'shopify_listing_variants', 'kc_listings', 'kc_catalog', 'kc_overrides'], load, { mount: false });

  const sync = data?.sync || null;
  const running = sync?.state === 'running' && Date.now() - Date.parse(sync.startedAt) < RUNNING_STALE_MS;
  async function reread() {
    if (isSending()) return;
    setBusy('sync'); setErr('');
    try { await api.kcSync(); await load(); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); }
    finally { setBusy(''); }
  }

  const cur = TABS.find((t) => t[0] === tab) || TABS[0];
  const rows = data?.rows || [];
  const sum = data?.summary || {};
  const inTab = useMemo(() => rows.filter((r) => cur[2].includes(r.status)), [rows, cur]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return inTab.filter((r) => (!status || r.status === status)
      && (!words.length || words.every((w) => `${r.title} ${r.style} ${r.sku} ${r.size}`.toLowerCase().includes(w))));
  }, [inTab, status, q]);
  useEffect(() => { setLimit(PAGE); }, [tab, status, q]);
  const page = shown.slice(0, limit);
  const picking = cur[0] === 'missing';
  const pickable = shown.filter((r) => r.can_send);
  const pickedHere = pickable.filter((r) => picked.has(r.key));
  const toggle = (k) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  // ANY change to the selection or the price throws the preview away: Send only ever acts on
  // a preview of exactly what is ticked now. `planSeq` drops a slow preview's late answer.
  const planSeq = useRef(0);
  const dropPlan = () => { planSeq.current += 1; setPlan(null); };
  const pickAll = (on) => { dropPlan(); setPicked((p) => { const n = new Set(p); for (const r of pickable.slice(0, 500)) { if (on) n.add(r.key); else n.delete(r.key); } return n; }); };
  const pctN = Number(pct);
  const pctOk = Number.isFinite(pctN) && pctN >= 50 && pctN <= 300;

  async function dryRun() {
    if (isSending()) return;
    setBusy('dry'); setErr(''); setPlanErr(''); sendStore.clear(me);
    const seq = ++planSeq.current;
    try { const p = await api.kcSubmit([...picked], pctN, true); if (seq === planSeq.current) setPlan(p); }
    catch (e) { if (e.unauthorized) onSignOut(); else if (seq === planSeq.current) setPlanErr(e.message || 'The request failed.'); }
    finally { setBusy(''); }
  }
  async function sendNow() {
    if (!plan?.items?.length || isSending()) return;             // one send at a time, whatever else was clicked
    if (!window.confirm(`Create ${plan.items.length} listing${plan.items.length === 1 ? '' : 's'} on KicksCrew? This writes to the live KicksCrew account.`)) return;
    if (!sendStore.start(me)) { if (!me) setErr('Sign in again before sending.'); return; }
    setErr('');
    // The outcome goes to the store in the SAME step that ends `sending`: whichever instance
    // of the page is on screen then shows it, and no instance sees "free" without it.
    let out = { result: null, sendErr: null };
    try {
      const r = await api.kcSubmit(plan.items.map((i) => i.key), pctN, false);
      // An answer that is not a whole result (its body was cut off) is not a result at all.
      out = kcSendResultOk(r) ? { result: r, sendErr: null } : { result: null, sendErr: { sure: false, message: 'the answer was cut off' } };
      dropPlan(); setPicked(new Set());
    } catch (e) {
      // A 401 is our own sign-in check, which runs before anything is sent.
      out = { result: null, sendErr: e.unauthorized ? { sure: true, message: 'Your sign-in had expired. Sign in and preview again.' } : kcSendFailure(e) };
      dropPlan(); if (e.unauthorized) onSignOut();
    }
    finally { sendStore.finish(out); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([csvOf(shown)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `kickscrew-${cur[0]}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <div className="app">
      <TopBar title="KicksCrew" onHome={onHome} onSignOut={onSignOut} />
      {err && <div className="error mt" role="alert" data-testid="kc-error">{err}</div>}
      <div className="card" data-kc="">
        <p className="muted sm">Our KicksCrew listings next to live Shopify stock, matched on style code and size. KicksCrew’s own Shopify app creates the listings; this page checks them and can list what it missed.</p>
        <div className="kc-sync">
          <button type="button" className="btn sm" disabled={busy === 'sync' || running || sending || data?.configured === false} onClick={reread}>{running ? 'Reading KicksCrew…' : '↻ Re-read now'}</button>
          <span className="muted xs" data-kc-sync="">
            {data?.configured === false ? 'KicksCrew isn’t set up on this server (no API key).'
              : running ? 'Reading our listings from KicksCrew… about a minute.'
              : sync?.state === 'error' ? `The last read failed: ${sync.error}${sync.lastOk ? ` Last good read ${when(sync.lastOk.at)}.` : ''}`
              : sync?.lastOk ? `KicksCrew read ${when(sync.lastOk.at)}: ${fmt(sync.lastOk.listings)} listings.${sync.lastOk.catalogLeft ? ` ${fmt(sync.lastOk.catalogLeft)} styles still to ask their catalogue about — re-read again.` : ''}${data?.auto ? ' Re-read every 30 minutes.' : ' Not re-read automatically on this machine.'}`
              : data ? 'Not read yet. Press Re-read now; the first read takes about a minute.' : err ? '' : 'Loading…'}
          </span>
        </div>
        {data && (
          <div className="kc-tiles">
            <div className="kc-tile"><b>{fmt(sum.listings)}</b><span>live on KicksCrew</span></div>
            <div className={`kc-tile ${sum.oversell + sum.only_kc ? 'bad' : ''}`}><b>{fmt((sum.oversell || 0) + (sum.only_kc || 0))}</b><span>oversell risk · {fmt(sum.oversell_units)} pairs</span></div>
            <div className={`kc-tile ${sum.name_match ? 'warn' : ''}`} title="Listed on KicksCrew; a Shopify product with no style code looks like the same shoe. Not confirmed — put the style code in the Shopify title."><b>{fmt(sum.name_match)}</b><span>matched by name · {fmt(sum.unconfirmed_units)} pairs to check</span></div>
            {sum.two_codes ? <div className="kc-tile bad" title="The Shopify title carries two style codes that KicksCrew sizes differently, or its catalogue has not answered for both. Compare the quantities by hand."><b>{fmt(sum.two_codes)}</b><span>two style codes · {fmt(sum.two_codes_units)} pairs to check by hand</span></div> : null}
            <div className={`kc-tile ${sum.not_listed ? 'warn' : ''}`}><b>{fmt(sum.not_listed)}</b><span>not on KicksCrew · {fmt(sum.not_listed_units)} pairs</span></div>
            <div className="kc-tile"><b>{fmt(sum.not_in_catalog)}</b><span>not in their catalogue</span></div>
            <div className="kc-tile ok"><b>{fmt(sum.synced)}</b><span>synced</span></div>
          </div>
        )}
      </div>

      <div className="tabs" role="tablist" aria-label="KicksCrew" data-guide="kc-tabs">
        {TABS.map(([k, label, sts]) => (
          <button key={k} type="button" role="tab" aria-selected={cur[0] === k} className={`tab${cur[0] === k ? ' active' : ''}`}
            onClick={() => { setTab(k); setStatus(''); }}>{label}{data ? <span className="kc-tab-n">{fmt(sts.reduce((n, s) => n + (sum[s] || 0), 0))}</span> : null}</button>
        ))}
      </div>

      <div className="card">
        <p className="muted sm">{TAB_HELP[cur[0]]}</p>
        <div className="kc-filters" data-guide="kc-filters">
          {cur[2].length > 1 && (
            <div className="seg sm" role="group" aria-label="Status">
              <button type="button" className={`seg-btn ${!status ? 'on' : ''}`} onClick={() => setStatus('')}>All<span className="seg-n">{fmt(inTab.length)}</span></button>
              {cur[2].filter((s) => sum[s]).map((s) => (
                <button key={s} type="button" className={`seg-btn ${status === s ? 'on' : ''}`} title={KC_STATUS[s].help} onClick={() => setStatus(status === s ? '' : s)}>
                  {KC_STATUS[s].label}<span className="seg-n">{fmt(sum[s])}</span>
                </button>
              ))}
            </div>
          )}
          <input className="input kc-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Shoe, style code, SKU or size" aria-label="Search" />
          <button type="button" className="btn sm ghost" disabled={!shown.length} onClick={download}>CSV ({fmt(shown.length)})</button>
        </div>

        {picking && (
          <div className="kc-submit" data-kc-submit="">
            <label className="kc-check"><input type="checkbox" checked={pickable.length > 0 && pickedHere.length === Math.min(pickable.length, 500)} onChange={(e) => pickAll(e.target.checked)} /> Tick all shown{pickable.length > 500 ? ' (first 500)' : ''}</label>
            <span className="muted sm"><b>{fmt(picked.size)}</b> ticked</span>
            <label className="kc-pct">Price <input className="input" type="number" min={50} max={300} step={1} inputMode="numeric" value={pct} onChange={(e) => { setPct(e.target.value); dropPlan(); }} aria-label="Percent of the Shopify price" /> % of the Shopify price, rounded up to a whole dollar</label>
            <button type="button" className="btn sm" disabled={!picked.size || !pctOk || busy === 'dry' || sending} onClick={dryRun}>{busy === 'dry' ? 'Working it out…' : `Preview${picked.size ? ` (${fmt(picked.size)})` : ''}`}</button>
          </div>
        )}
        {picking && !pctOk && <p className="kc-fix-bad xs" data-kc-pct-bad="">The price must be a number from 50 to 300 (% of the Shopify price). Preview waits until it is.</p>}
        {picking && planErr && (
          <div className="error mt" role="alert" data-kc-plan-error="">
            <b>The preview was not made.</b> {planErr} Nothing was sent. <button type="button" className="btn ghost sm" onClick={() => setPlanErr('')}>Dismiss</button>
          </div>
        )}
        {picking && plan && (
          <div className="kc-plan" data-kc-plan="">
            <b>Preview — nothing has been sent yet.</b> {fmt(plan.items.length)} listing{plan.items.length === 1 ? '' : 's'} would be created{plan.skipped.length ? <>, {fmt(plan.skipped.length)} left out</> : null}.
            {plan.items.length > 0 && (
              <div className="kc-table-wrap"><table className="kc-table">
                <thead><tr><th>Shoe</th><th>Style code</th><th>Size (US)</th><th className="num">Qty</th><th className="num">Shopify price</th><th className="num">KicksCrew price</th></tr></thead>
                <tbody>{plan.items.slice(0, 200).map((i) => (
                  <tr key={i.key}><td>{i.title}</td><td className="mono">{i.send.model_no}</td><td>{i.send.size}</td><td className="num">{i.send.qty}</td><td className="num">{money(i.shop_price)}</td><td className="num"><b>{money(i.send.price)}</b></td></tr>
                ))}</tbody>
              </table></div>
            )}
            {plan.items.length > 200 && <p className="muted xs">Showing the first 200 of {fmt(plan.items.length)}.</p>}
            {plan.skipped.length > 0 && <p className="muted xs">Left out: {plan.skipped.slice(0, 8).map((s) => `${s.key.replace('|', ' size ')} — ${s.why}`).join(' · ')}{plan.skipped.length > 8 ? ' …' : ''}</p>}
            <div className="kc-plan-actions" data-guide="kc-plan-actions">
              {data?.sendEnabled === false
                ? <span className="muted sm" data-kc-send-off="">Sending to KicksCrew is switched off for now. This preview is what would be listed.</span>
                : canSend
                ? <button type="button" className="btn primary sm" disabled={!plan.items.length || sending} onClick={sendNow}>{sending ? 'Sending…' : `Send ${fmt(plan.items.length)} to KicksCrew`}</button>
                : <span className="muted sm">Sending needs an admin, or the “Connect integrations” privilege.</span>}
              <button type="button" className="btn ghost sm" onClick={dropPlan}>Close</button>
            </div>
          </div>
        )}
        {sendErr && (
          <div className="error mt" role="alert" data-kc-send-error="">
            {sendErr.sure
              ? <><b>Not sent.</b> {sendErr.message}</>
              : <><b>It is not known whether this was sent.</b> The answer did not reach this page ({sendErr.message}). KicksCrew may have created the listings. Do not send them again: check the KicksCrew seller portal, or wait for the next re-read.</>}
            {' '}<button type="button" className="btn ghost sm" onClick={() => sendStore.clear(me, 'sendErr')}>Dismiss</button>
          </div>
        )}
        {result && (
          <div className={`${result.failed || result.uncertain || result.notAttempted || result.auditFailed || result.errors?.length ? 'error' : 'ok'} mt`} role="status" data-kc-result="">
            KicksCrew accepted <b>{fmt(result.sent)}</b> of {fmt(result.items?.length)} listing{result.items?.length === 1 ? '' : 's'}.
            {result.uncertain ? <> <b>{fmt(result.uncertain)} uncertain</b>: KicksCrew did not confirm them, so they may or may not exist. They are held for an hour and cannot be sent again until then; check the KicksCrew seller portal.</> : null}
            {result.stopped ? <> The send stopped: {result.stopped}</> : null}
            {result.auditFailed ? <> <b>The record of this send could not be saved in full</b> — note the numbers on this line.</> : null}
            {result.failed ? <> {fmt(result.failed)} refused.</> : null}
            {result.notAttempted ? <> {fmt(result.notAttempted)} not attempted after the stop.</> : null}
            {result.skipped?.length ? <> {fmt(result.skipped.length)} left out by the live check (already listed, sold, held or changed).</> : null}
            {result.errors?.length ? <> {fmt(result.errors.length)} error{result.errors.length === 1 ? '' : 's'}: {result.errors.slice(0, 5).map((e) => (typeof e === 'string' ? e : e?.message || JSON.stringify(e ?? 'error'))).join(' · ')}</> : null}
            {' '}KicksCrew is being re-read; the lines update when that finishes.
            {' '}<button type="button" className="btn ghost sm" onClick={() => sendStore.clear(me)}>Dismiss</button>
          </div>
        )}

        {fixNote && <div className="ok mt" role="status" data-kc-fix-note="">{fixNote} <button type="button" className="btn ghost sm" onClick={() => setFixNote('')}>Dismiss</button></div>}
        {!data && err ? (
          // A first read that failed is not a list still on its way: say so, with a way to read again.
          <p className="muted sm" data-testid="kc-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={load}>↻ Try again</button></p>
        ) : !data ? <p className="muted sm" data-testid="kc-loading">Loading…</p> : !shown.length ? <p className="muted sm kc-empty">{inTab.length ? 'Nothing matches that search.' : 'Nothing here.'}</p> : (
          <div className="kc-table-wrap">
            <table className="kc-table" data-kc-table="">
              <thead><tr>
                {picking && <th />}
                <th>Shoe</th><th>Size</th><th className="num">Shopify</th><th className="num">KicksCrew</th><th className="num">Shopify price</th><th className="num">KicksCrew price</th><th>Status</th><th />
              </tr></thead>
              <tbody>
                {page.map((r) => (
                  <tr key={r.key} className={picked.has(r.key) && picking ? 'on' : ''} data-kc-row={r.key}>
                    {picking && <td><input type="checkbox" aria-label={`Pick ${r.style} size ${r.size}`} disabled={!r.can_send} title={r.can_send ? undefined : r.multi ? 'The Shopify title carries two style codes — list this shoe on KicksCrew by hand.' : r.no_pid_qty > 0 ? 'Some of its Shopify stock cannot be re-checked live.' : 'Matched to KicksCrew by name only — put the style code in the Shopify title first.'} checked={picked.has(r.key) && r.can_send} onChange={() => { toggle(r.key); dropPlan(); }} /></td>}
                    <td data-label="Shoe">
                      <span className="kc-title">{r.title || (r.status === 'only_kc' ? 'No Shopify product matches this listing' : '—')}</span>
                      <span className="muted xs kc-meta">{r.style ? <b className="mono">{r.style}</b> : 'no style code'}{r.sku ? <> · SKU {r.sku}</> : null}
                        {r.matched_by === 'name' && <span className="kc-byname" title="The Shopify title has no style code, so this was paired with the KicksCrew listing by the shoe’s name and sizes. Check it if it looks wrong.">matched by name</span>}
                        {r.ov_code && <span className="kc-byname kc-ov" data-kc-ov="code" title={`Style code set on this page only. The Shopify title still reads: ${r.orig_title || '—'}`}>code set here</span>}</span>
                    </td>
                    <td data-label="Size">{r.size || '—'}{r.ov_size && <span className="kc-byname kc-ov" data-kc-ov="size" title={`Size set on this page only. Shopify still says ${r.orig_size || '—'}.`}>set here · Shopify {r.orig_size || '—'}</span>}</td>
                    <td className="num" data-label="Shopify">{r.variants ? r.shop_qty : '—'}</td>
                    <td className="num" data-label="KicksCrew">{r.kc_ids.length ? r.kc_qty : '—'}{r.over_by > 0 && <span className="kc-over">+{r.over_by}</span>}</td>
                    <td className="num" data-label="Shopify price">{money(r.shop_price)}</td>
                    <td className="num" data-label="KicksCrew price">{money(r.kc_price)}{r.kc_lowest ? <span className="kc-low" title="The lowest price on KicksCrew for this size">lowest</span> : null}</td>
                    <td data-label="Status"><span className={`kc-chip ${KC_STATUS[r.status]?.cls || ''}`} title={KC_STATUS[r.status]?.help}>{KC_STATUS[r.status]?.label || r.status}</span></td>
                    <td className="kc-fix-cell">
                      {QTY_STATUSES.includes(r.status) && r.kc_ids?.length > 0 && (
                        <button type="button" className="btn ghost sm" disabled={sending} onClick={() => { setFixNote(''); setCount(r); }}
                          title="Set the KicksCrew quantity to the right count"># Correct count</button>
                      )}
                      {(r.fix_products?.length || r.fix_variants?.length) ? (
                        <button type="button" className="btn ghost sm" disabled={sending} onClick={() => { setFixNote(''); setFix(r); }}
                          title="Enter the right style code, or correct the size">✎ Code / size</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > limit && <button type="button" className="btn ghost sm kc-more" onClick={() => setLimit((n) => n + PAGE)}>Show {fmt(Math.min(PAGE, shown.length - limit))} more ({fmt(shown.length - limit)} left)</button>}
          </div>
        )}
      </div>
      <PageGuide name="KicksCrew" help={kicksCrewHelp(canSend)} tour={kicksCrewTour} fallback="all"
        closeSignal={(count ? 1 : 0) + (fix ? 2 : 0)}
        helpKey={kicksCrewHelpKey({ loaded: !!data, error: !!err, configured: data?.configured !== false, sending,
          sendErr: sendErr ? (sendErr.sure ? 'refused' : 'unknown') : '',
          result: result ? (result.failed || result.uncertain || result.notAttempted || result.auditFailed || result.errors?.length ? 'problem' : 'ok') : '',
          plan: picking && !!plan, sendEnabled: data?.sendEnabled !== false, canSend, planError: picking && !!planErr,
          reading: running, readFailed: sync?.state === 'error', read: !!sync?.lastOk, note: !!fixNote,
          tab: cur[0], inTab: inTab.length, shown: shown.length, picked: picked.size, pctBad: picking && !pctOk })} />
      {count && (
        <KcCountModal row={count} canWrite={canSend} sendEnabled={data?.sendEnabled !== false} adminStore={data?.adminStore || ''}
          onClose={() => setCount(null)} onSignOut={onSignOut}
          onDone={(note) => { setCount(null); setFixNote(note); load(); }} />
      )}
      {fix && (
        <KcFixModal row={fix} onClose={() => setFix(null)} onSignOut={onSignOut}
          onDone={(note) => { setFix(null); setFixNote(note); dropPlan(); load(); }} />
      )}
    </div>
  );
}

// Oversell check → "# Correct count": set the quantity of ONE KicksCrew listing.
// Our copy of Shopify can be 30 minutes old, so the dialog asks the server for both counts
// LIVE when it opens, and still tells the person to verify the exact count on Shopify before
// saving — the server refuses a count above Shopify's live count either way. The price is not
// touched; 0 delists the size. api/kickscrew/qty.js.
function KcCountModal({ row, canWrite, sendEnabled, adminStore, onClose, onDone, onSignOut }) {
  const [live, setLive] = useState(null);
  const [qty, setQty] = useState('');
  const [busy, setBusy] = useState('check');
  const [error, setError] = useState('');
  const check = async () => {
    setBusy('check'); setError('');
    try {
      const r = await api.kcQtyCheck(row.key);
      setLive(r); setQty((q) => (q === '' ? String(Math.min(r.shopQty, 9999)) : q));
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      setError(e.message);
    } finally { setBusy(''); }
  };
  useEffect(() => { check(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const n = /^\d{1,4}$/.test(qty.trim()) ? Number(qty.trim()) : null;
  const tooMany = live && n != null && n > live.shopQty;
  const same = live && n != null && n === live.kcQty;
  const save = async () => {
    setBusy('save'); setError('');
    try {
      const r = await api.kcQtySet(row.key, n);
      if (r.state === 'accepted') return onDone(`KicksCrew ${r.style} size ${r.size}: count set to ${r.to} (was ${r.from}).${r.to === 0 ? ' The size is delisted.' : ''} KicksCrew is being re-read; the line updates when that finishes.`);
      setError(r.state === 'failed'
        ? `KicksCrew refused the change${r.error ? ` (${r.error})` : ''}. Nothing was changed.`
        : `It is not known whether KicksCrew took the change${r.error ? ` (${r.error})` : ''}. Check the KicksCrew seller portal before trying again.`);
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      setError(e.message);
      if (e.data?.shopQty != null) setLive((l) => (l ? { ...l, shopQty: e.data.shopQty, kcQty: e.data.kcQty ?? l.kcQty } : l));
    } finally { setBusy(''); }
  };
  const pid = (row.product_ids || [])[0];
  const shopUrl = adminStore && pid ? `https://admin.shopify.com/store/${adminStore}/products/${String(pid).split('/').pop()}` : null;
  return (
    <div className="modal-overlay" onClick={busy === 'save' ? undefined : onClose}>
      <div className="modal kc-fix" role="dialog" aria-modal="true" aria-label="Correct count" onClick={(e) => e.stopPropagation()} data-kc-count="">
        <h3 className="modal-title">Correct the KicksCrew count</h3>
        <p className="modal-msg">{row.title || row.style || '—'} · size <b>{row.size || '—'}</b>{row.style ? <span className="muted"> · {row.style}</span> : null}</p>
        <div className="kc-count-note" role="note" data-kc-count-note="">
          <b>Verify the exact count on Shopify before you save.</b> This page’s Shopify numbers can be up to 30 minutes
          old. The counts below were read live just now — check the size on Shopify itself and enter that number.
          {shopUrl && <> <a href={shopUrl} target="_blank" rel="noreferrer">Open this product on Shopify ↗</a></>}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="kc-count-grid">
          <div><span className="muted xs">Shopify now</span><b data-kc-live-shop="">{live ? live.shopQty : '…'}</b></div>
          <div><span className="muted xs">KicksCrew now</span><b data-kc-live-kc="">{live ? live.kcQty : '…'}</b></div>
          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={check}>{busy === 'check' ? 'Reading…' : '↻ Read again'}</button>
        </div>
        {live && live.status === 'gone' && <p className="muted sm">KicksCrew no longer lists this size — there is nothing to correct.</p>}
        {live && live.status !== 'gone' && live.listings !== 1 && <p className="muted sm">KicksCrew holds {live.listings} listings for this size, so one count cannot be set here. Correct it in the KicksCrew seller portal.</p>}
        {live && live.status !== 'gone' && live.listings === 1 && (
          <label className="kc-fix-field">
            <span>Correct count for KicksCrew</span>
            <input className="input" type="number" min={0} max={live.shopQty} step={1} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} disabled={!!busy} aria-label="Correct count" />
            {tooMany && <span className="kc-fix-bad xs">Shopify has {live.shopQty} right now. KicksCrew cannot be set higher — correct the Shopify count first if it is wrong.</span>}
            {n === 0 && <span className="muted xs">0 takes this size off KicksCrew.</span>}
            <span className="muted xs">The price is not changed. KicksCrew takes its own unshipped orders off this number.</span>
          </label>
        )}
        {!sendEnabled && <p className="muted sm" data-kc-count-off="">Writing to KicksCrew is switched off on this server, so the count can be checked here but not saved.</p>}
        {sendEnabled && !canWrite && <p className="muted sm">Saving needs an admin, or the “Connect integrations” privilege.</p>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy === 'save'}>Cancel</button>
          <button type="button" className="btn primary" onClick={save}
            disabled={!!busy || !live || live.status === 'gone' || live.listings !== 1 || n == null || tooMany || same || !sendEnabled || !canWrite}>
            {busy === 'save' ? 'Saving…' : same ? 'Already that count' : `Set KicksCrew to ${n ?? '…'}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// Correct the style code and/or the size behind one line. The person chooses where the
// correction lives: on this page only (Shopify untouched — the compare, the catalogue
// lookups and a send read Shopify as if it said so), or on the Shopify listing itself.
// A style code belongs to the whole Shopify product (every size of it); a size to this
// size only. The server re-checks everything (api/kickscrew/fix.js).
function KcFixModal({ row, onClose, onDone, onSignOut }) {
  const [code, setCode] = useState(row.style || '');
  const [size, setSize] = useState(row.size || '');
  const [toShopify, setToShopify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const c = code.trim(); const z = size.trim();
  const hasProduct = (row.fix_products || []).length > 0;
  const hasVariant = (row.fix_variants || []).length > 0;
  // A field is sent when the person changed it — or when it is a page-only correction being
  // moved onto Shopify. An untouched field is never rewritten.
  const sendCode = hasProduct && !!c && (c !== (row.style || '') || (toShopify && !!row.ov_code));
  const sendSize = hasVariant && !!z && (z !== (row.size || '') || (toShopify && !!row.ov_size));
  const codeBad = !!c && c !== (row.style || '') && !kcCodeOk(c);
  const sizeBad = !!z && z !== (row.size || '') && !kcSizeOk(z);
  const shopTitle = row.orig_title || row.title || '';
  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.kcFix({
        productIds: sendCode ? row.fix_products : [], variantIds: sendSize ? row.fix_variants : [],
        ...(sendCode ? { code: c } : {}), ...(sendSize ? { size: z } : {}), shopify: toShopify,
      });
      const parts = [sendCode ? `style code ${c}` : null, sendSize ? `size ${z}` : null].filter(Boolean).join(' and ');
      const failed = (r.failed || []).length;
      onDone(`${toShopify ? 'Changed on the Shopify listing' : 'Saved for the KicksCrew page only (Shopify not changed)'}: ${parts}.`
        + (failed ? ` ${failed} could not be changed: ${r.failed[0].error}` : ''));
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      setError(e.message); setBusy(false);
    }
  };
  const undo = async (what) => {
    setBusy(true); setError('');
    try {
      await api.kcFix({ clear: true, what, productIds: row.fix_products || [], variantIds: row.fix_variants || [] });
      onDone(`The ${what === 'code' ? 'style code' : 'size'} set on this page was removed. Shopify’s own value is used again.`);
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      setError(e.message); setBusy(false);
    }
  };
  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <div className="modal kc-fix" role="dialog" aria-modal="true" aria-label="Style code and size" onClick={(e) => e.stopPropagation()} data-kc-fix="">
        <h3 className="modal-title">Style code / size</h3>
        <p className="modal-msg">{shopTitle || '—'}{row.sku ? <span className="muted"> · SKU {row.sku}</span> : null}</p>
        {error && <div className="error" role="alert">{error}</div>}
        <label className="kc-fix-field">
          <span>Style code (as KicksCrew writes it)</span>
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="DD1391-100" disabled={!hasProduct || busy} autoFocus aria-label="Style code" />
          {codeBad && <span className="kc-fix-bad xs">Letters, digits and hyphens, at least three digits — DD1391-100, 1K80-191-303-WHT.</span>}
          {hasProduct && <span className="muted xs">Applies to every size of this Shopify product.</span>}
          {row.ov_code && <button type="button" className="link-btn xs" disabled={busy} onClick={() => undo('code')}>Remove the code set on this page</button>}
        </label>
        <label className="kc-fix-field">
          <span>Size (US)</span>
          <input className="input" value={size} onChange={(e) => setSize(e.target.value)} placeholder="9.5" disabled={!hasVariant || busy} aria-label="Size" />
          {sizeBad && <span className="kc-fix-bad xs">A size like 9, 10.5, 7Y, 12C or 8.5W.</span>}
          {hasVariant && <span className="muted xs">Applies to this size only.</span>}
          {row.ov_size && <button type="button" className="link-btn xs" disabled={busy} onClick={() => undo('size')}>Remove the size set on this page (Shopify says {row.orig_size || '—'})</button>}
        </label>
        <fieldset className="kc-fix-where">
          <legend>Where should this change apply?</legend>
          <label><input type="radio" name="kc-fix-where" checked={!toShopify} onChange={() => setToShopify(false)} disabled={busy} />
            <span><b>KicksCrew page only</b> — the Shopify listing is not changed. This page, and a send to KicksCrew, use the corrected value.</span></label>
          <label><input type="radio" name="kc-fix-where" checked={toShopify} onChange={() => setToShopify(true)} disabled={busy} />
            <span><b>Also change the Shopify listing</b> — live, for every channel that reads Shopify.</span></label>
        </fieldset>
        {toShopify && (sendCode || sendSize) && (
          <div className="kc-fix-preview sm" data-kc-fix-preview="">
            {sendCode && !codeBad && <div>Shopify title becomes: <b>{kcTitleWithCode(shopTitle, c)}</b></div>}
            {sendSize && !sizeBad && <div>Shopify size becomes: <b>{z}</b> (was {row.orig_size || row.size || '—'})</div>}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy || codeBad || sizeBad || (!sendCode && !sendSize)} onClick={save}>
            {busy ? 'Saving…' : toShopify ? 'Save and change Shopify' : 'Save for KicksCrew only'}
          </button>
        </div>
      </div>
    </div>
  );
}
