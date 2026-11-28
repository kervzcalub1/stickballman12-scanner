// KicksCrew (docs/context/kickscrew.md) — /kickscrew (admin), /ph/kickscrew (PH).
// Every Shopify shoe + size against our KicksCrew listings, one status each. The server keeps
// the copies (KicksCrew every 30 min on the live server, Shopify by its own sync); this page
// reads them. Tabs are views of the same lines:
//   Needs attention · Oversell check · Not on KicksCrew (pick → preview → send) · Catalogue gaps · Everything
// The rules live in src/lib/kicksCrew.js. Only "Send to KicksCrew" writes anything, and the
// server plans that again from its own data.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { PH_DATETIME } from '../lib/format.js';
import { hasPriv } from '../lib/constants.js';
import { KC_STATUS, KC_ORDER, KC_PROBLEMS } from '../lib/kicksCrew.js';

const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const when = (iso) => (iso ? `${PH_DATETIME.format(new Date(iso))} EST` : '—');
const money = (n) => (n == null ? '—' : `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const RUNNING_STALE_MS = 10 * 60 * 1000;
const PAGE = 300;

const TABS = [
  ['attention', 'Needs attention', KC_PROBLEMS],
  ['oversell', 'Oversell check', ['oversell', 'only_kc', 'name_match']],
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
  const [result, setResult] = useState(null); // the send's answer
  const [limit, setLimit] = useState(PAGE);
  const canSend = ['admin', 'superadmin'].includes(user?.role) || hasPriv(user, 'connect_integrations');

  async function load() {
    try { setData(await api.kcListings()); setErr(''); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['app_settings', 'shopify_listing_variants', 'kc_listings', 'kc_catalog'], load, { mount: false });

  const sync = data?.sync || null;
  const running = sync?.state === 'running' && Date.now() - Date.parse(sync.startedAt) < RUNNING_STALE_MS;
  async function reread() {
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
    setBusy('dry'); setErr(''); setResult(null);
    const seq = ++planSeq.current;
    try { const p = await api.kcSubmit([...picked], pctN, true); if (seq === planSeq.current) setPlan(p); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); }
    finally { setBusy(''); }
  }
  async function sendNow() {
    if (!plan?.items?.length) return;
    if (!window.confirm(`Create ${plan.items.length} listing${plan.items.length === 1 ? '' : 's'} on KicksCrew? This writes to the live KicksCrew account.`)) return;
    setBusy('send'); setErr('');
    try {
      const r = await api.kcSubmit(plan.items.map((i) => i.key), pctN, false);
      setResult(r); dropPlan(); setPicked(new Set()); await load();
    } catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); }
    finally { setBusy(''); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([csvOf(shown)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `kickscrew-${cur[0]}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <div className="app">
      <TopBar title="KicksCrew" onHome={onHome} onSignOut={onSignOut} />
      {err && <div className="error mt" role="alert">{err}</div>}
      <div className="card" data-kc="">
        <p className="muted sm">Our KicksCrew listings next to live Shopify stock, matched on style code and size. KicksCrew’s own Shopify app creates the listings; this page checks them and can list what it missed.</p>
        <div className="kc-sync">
          <button type="button" className="btn sm" disabled={busy === 'sync' || running || data?.configured === false} onClick={reread}>{running ? 'Reading KicksCrew…' : '↻ Re-read now'}</button>
          <span className="muted xs" data-kc-sync="">
            {data?.configured === false ? 'KicksCrew isn’t set up on this server (no API key).'
              : running ? 'Reading our listings from KicksCrew… about a minute.'
              : sync?.state === 'error' ? `The last read failed: ${sync.error}${sync.lastOk ? ` Last good read ${when(sync.lastOk.at)}.` : ''}`
              : sync?.lastOk ? `KicksCrew read ${when(sync.lastOk.at)}: ${fmt(sync.lastOk.listings)} listings.${sync.lastOk.catalogLeft ? ` ${fmt(sync.lastOk.catalogLeft)} styles still to ask their catalogue about — re-read again.` : ''}${data?.auto ? ' Re-read every 30 minutes.' : ' Not re-read automatically on this machine.'}`
              : data ? 'Not read yet. Press Re-read now; the first read takes about a minute.' : 'Loading…'}
          </span>
        </div>
        {data && (
          <div className="kc-tiles">
            <div className="kc-tile"><b>{fmt(sum.listings)}</b><span>live on KicksCrew</span></div>
            <div className={`kc-tile ${sum.oversell + sum.only_kc ? 'bad' : ''}`}><b>{fmt((sum.oversell || 0) + (sum.only_kc || 0))}</b><span>oversell risk · {fmt(sum.oversell_units)} pairs</span></div>
            <div className={`kc-tile ${sum.name_match ? 'warn' : ''}`} title="Listed on KicksCrew; a Shopify product with no style code looks like the same shoe. Not confirmed — put the style code in the Shopify title."><b>{fmt(sum.name_match)}</b><span>matched by name · {fmt(sum.unconfirmed_units)} pairs to check</span></div>
            <div className={`kc-tile ${sum.not_listed ? 'warn' : ''}`}><b>{fmt(sum.not_listed)}</b><span>not on KicksCrew · {fmt(sum.not_listed_units)} pairs</span></div>
            <div className="kc-tile"><b>{fmt(sum.not_in_catalog)}</b><span>not in their catalogue</span></div>
            <div className="kc-tile ok"><b>{fmt(sum.synced)}</b><span>synced</span></div>
          </div>
        )}
      </div>

      <div className="tabs" role="tablist" aria-label="KicksCrew">
        {TABS.map(([k, label, sts]) => (
          <button key={k} type="button" role="tab" aria-selected={cur[0] === k} className={`tab${cur[0] === k ? ' active' : ''}`}
            onClick={() => { setTab(k); setStatus(''); }}>{label}{data ? <span className="kc-tab-n">{fmt(sts.reduce((n, s) => n + (sum[s] || 0), 0))}</span> : null}</button>
        ))}
      </div>

      <div className="card">
        <p className="muted sm">{TAB_HELP[cur[0]]}</p>
        <div className="kc-filters">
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
            <button type="button" className="btn sm" disabled={!picked.size || !pctOk || busy === 'dry'} onClick={dryRun}>{busy === 'dry' ? 'Working it out…' : `Preview${picked.size ? ` (${fmt(picked.size)})` : ''}`}</button>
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
            <div className="kc-plan-actions">
              {data?.sendEnabled === false
                ? <span className="muted sm" data-kc-send-off="">Sending to KicksCrew is switched off for now. This preview is what would be listed.</span>
                : canSend
                ? <button type="button" className="btn primary sm" disabled={!plan.items.length || busy === 'send'} onClick={sendNow}>{busy === 'send' ? 'Sending…' : `Send ${fmt(plan.items.length)} to KicksCrew`}</button>
                : <span className="muted sm">Sending needs an admin, or the “Connect integrations” privilege.</span>}
              <button type="button" className="btn ghost sm" onClick={dropPlan}>Close</button>
            </div>
          </div>
        )}
        {result && (
          <div className={`${result.failed || result.uncertain || result.notAttempted || result.errors?.length ? 'error' : 'ok'} mt`} role="status" data-kc-result="">
            KicksCrew accepted <b>{fmt(result.sent)}</b> of {fmt(result.items.length)} listing{result.items.length === 1 ? '' : 's'}.
            {result.uncertain ? <> <b>{fmt(result.uncertain)} uncertain</b>: KicksCrew did not answer, so they may or may not exist. Do not send them again until the re-read shows what is there.</> : null}
            {result.failed ? <> {fmt(result.failed)} refused.</> : null}
            {result.notAttempted ? <> {fmt(result.notAttempted)} not attempted after the stop.</> : null}
            {result.skipped?.length ? <> {fmt(result.skipped.length)} left out by the live check (already listed, sold or changed).</> : null}
            {result.errors?.length ? <> {fmt(result.errors.length)} error{result.errors.length === 1 ? '' : 's'}: {result.errors.slice(0, 5).map((e) => (typeof e === 'string' ? e : e.message || JSON.stringify(e))).join(' · ')}</> : null}
            {' '}KicksCrew is being re-read; the lines update when that finishes.
          </div>
        )}

        {!data ? <p className="muted sm">Loading…</p> : !shown.length ? <p className="muted sm kc-empty">{inTab.length ? 'Nothing matches that search.' : 'Nothing here.'}</p> : (
          <div className="kc-table-wrap">
            <table className="kc-table" data-kc-table="">
              <thead><tr>
                {picking && <th />}
                <th>Shoe</th><th>Size</th><th className="num">Shopify</th><th className="num">KicksCrew</th><th className="num">Shopify price</th><th className="num">KicksCrew price</th><th>Status</th>
              </tr></thead>
              <tbody>
                {page.map((r) => (
                  <tr key={r.key} className={picked.has(r.key) && picking ? 'on' : ''} data-kc-row={r.key}>
                    {picking && <td><input type="checkbox" aria-label={`Pick ${r.style} size ${r.size}`} disabled={!r.can_send} title={r.can_send ? undefined : 'Matched to KicksCrew by name only — put the style code in the Shopify title first.'} checked={picked.has(r.key) && r.can_send} onChange={() => { toggle(r.key); dropPlan(); }} /></td>}
                    <td data-label="Shoe">
                      <span className="kc-title">{r.title || (r.status === 'only_kc' ? 'No Shopify product matches this listing' : '—')}</span>
                      <span className="muted xs kc-meta">{r.style ? <b className="mono">{r.style}</b> : 'no style code'}{r.sku ? <> · SKU {r.sku}</> : null}
                        {r.matched_by === 'name' && <span className="kc-byname" title="The Shopify title has no style code, so this was paired with the KicksCrew listing by the shoe’s name and sizes. Check it if it looks wrong.">matched by name</span>}</span>
                    </td>
                    <td data-label="Size">{r.size || '—'}</td>
                    <td className="num" data-label="Shopify">{r.variants ? r.shop_qty : '—'}</td>
                    <td className="num" data-label="KicksCrew">{r.kc_ids.length ? r.kc_qty : '—'}{r.over_by > 0 && <span className="kc-over">+{r.over_by}</span>}</td>
                    <td className="num" data-label="Shopify price">{money(r.shop_price)}</td>
                    <td className="num" data-label="KicksCrew price">{money(r.kc_price)}{r.kc_lowest ? <span className="kc-low" title="The lowest price on KicksCrew for this size">lowest</span> : null}</td>
                    <td data-label="Status"><span className={`kc-chip ${KC_STATUS[r.status]?.cls || ''}`} title={KC_STATUS[r.status]?.help}>{KC_STATUS[r.status]?.label || r.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > limit && <button type="button" className="btn ghost sm kc-more" onClick={() => setLimit((n) => n + PAGE)}>Show {fmt(Math.min(PAGE, shown.length - limit))} more ({fmt(shown.length - limit)} left)</button>}
          </div>
        )}
      </div>
    </div>
  );
}
