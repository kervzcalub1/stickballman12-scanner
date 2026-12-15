// Count Existing Stock → "Counted old stock" (docs/context/existing-stock.md).
// Every old-stock pair we hold, grouped by SKU; tick shoes and "Check against Shopify" to see,
// per size, what Shopify has for sale next to what we hold - and which old stock is not
// listed at all. The check is run by the SERVER (one shoe at a time, read-only); this screen
// starts it and follows the results live. Warehouse + admin only (never the PH team).
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLive, useInboundSites } from '../hooks.js';
import { ShoeThumb } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { inboundSiteLabel, cleanInboundSite } from '../lib/inboundSites.js';
import { PH_DATETIME, estToday } from '../lib/format.js';
import { compareSizes } from '../lib/codes.js';
import { downloadCSV } from '../lib/csv.js';
import { FAMILIES, VERDICTS, EXISTING_CHECK_MAX, existingCheckCsv } from '../lib/existingCheck.js';

const PAGE = 50;
const when = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };
const FILTERS = [['', 'All'], ['not_listed', 'Not listed'], ['mismatch', 'Mismatch'], ['match', 'Match'], ['error', 'Could not check'], ['unchecked', 'Not checked yet']];
const toneOf = (z) => (z.code === 'error' ? 'muted' : VERDICTS[z.code]?.tone || 'muted');

export function ExistingStockList({ onSignOut }) {
  const siteList = useInboundSites();
  const [q, setQ] = useQueryParam('q');
  const [typed, setTyped] = useState(q);
  const [locParam, setLoc] = useQueryParam('loc');
  const loc = cleanInboundSite(locParam) || '';
  const [vParam, setV] = useQueryParam('v');
  const verdict = FILTERS.some(([k]) => k === vParam) ? vParam : '';
  const [data, setData] = useState(null);       // { groups, total, totalPairs }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(() => new Set());   // ticked SKU keys
  const [run, setRun] = useState(null);         // the latest check run
  const shown = useRef(PAGE);
  const fail = (err) => { if (err.unauthorized) return onSignOut(); setError(err.message); return undefined; };

  // The first `n` groups, 200 at a time (the server's page limit).
  async function fetchGroups(n) {
    let out = null;
    for (let off = 0; off < n; off += 200) {
      const d = await api.existingStockList({ q, site: loc, verdict, limit: Math.min(200, n - off), offset: off });
      out = out ? { ...d, groups: [...out.groups, ...d.groups] } : d;
      if (d.groups.length < Math.min(200, n - off)) break;
    }
    return out;
  }
  async function load(n = PAGE) {
    setError('');
    try { shown.current = n; setData(await fetchGroups(n)); } catch (err) { fail(err); }
  }
  useEffect(() => { setData(null); load(PAGE); }, [q, loc, verdict]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.existingCheckRun().then((d) => setRun(d.run)).catch(() => {}); }, []);

  // LIVE: results land one shoe at a time while a run is going; a count saved on the other
  // tab (or by someone else) adds pairs. Ticks and filters stay as they are.
  useLive(['existing_shopify_checks', 'existing_check_runs', 'items'], async () => {
    const [d, r] = await Promise.all([fetchGroups(shown.current), api.existingCheckRun()]);
    setData((cur) => (JSON.stringify(cur) === JSON.stringify(d) ? cur : d));
    setRun(r.run);
  }, { mount: false, paused: data == null });

  const groups = data?.groups || [];
  const checkable = groups.filter((g) => g.key);
  const allTicked = checkable.length > 0 && checkable.every((g) => sel.has(g.key));
  const toggle = (k) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleAll = () => setSel((s) => {
    const n = new Set(s);
    checkable.forEach((g) => (allTicked ? n.delete(g.key) : n.add(g.key)));
    return n;
  });
  const running = run?.status === 'running';

  async function startCheck(payload) {
    setBusy(true); setError(''); setNotice('');
    try {
      const { run: r } = await api.existingCheckStart(payload);
      setRun(r);
      if (payload.skus) setSel(new Set());
      setNotice(`Checking ${r.total} ${r.total === 1 ? 'shoe' : 'shoes'} against Shopify. You can keep working; the answers fill in below.`);
    } catch (err) { if (err.run) setRun(err.run); fail(err); } finally { setBusy(false); }
  }
  function check() {
    // The SKU as it is written on the pairs (the key is its upper-case form).
    const skus = groups.filter((g) => g.key && sel.has(g.key)).map((g) => g.sku);
    const hidden = sel.size - skus.length;
    if (!skus.length) { setError(hidden ? 'The ticked shoes are not in this list any more. Tick them again.' : 'Tick at least one shoe to check.'); return; }
    if (skus.length > EXISTING_CHECK_MAX) { setError(`That is ${skus.length} shoes. Check ${EXISTING_CHECK_MAX} at a time.`); return; }
    startCheck({ skus });
  }
  async function csv() {
    setBusy(true); setError('');
    try {
      const { rows } = await api.existingCheckExport({ q, site: loc, verdict: verdict === 'unchecked' ? '' : verdict });
      if (!rows.length) { setError('Nothing has been checked yet, so there is nothing to download.'); return; }
      downloadCSV(`old-stock-vs-shopify-${estToday()}.csv`, existingCheckCsv(rows.map((g) => ({
        sku: g.sku, name: g.name, location: (g.sites || []).map(inboundSiteLabel).join(' / '),
        checked: when(g.check.checked_at), by: g.check.checked_by || '', rollup: g.check.rollup, sizes: g.check.sizes,
      }))));
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  return (
    <div className="card exl" data-testid="exl">
      <form className="searchrow" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}>
        <input placeholder="Search old stock by name or SKU" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button className="btn primary">Search</button>
        {q && <button type="button" className="btn ghost" onClick={() => { setTyped(''); setQ(''); }}>Clear</button>}
        <select aria-label="Location" data-testid="exl-loc" value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">All locations</option>
          {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </form>

      <div className="exl-filters" role="tablist" aria-label="Shopify check">
        {FILTERS.map(([k, label]) => (
          <button key={k || 'all'} type="button" role="tab" aria-selected={verdict === k} className={`chip-btn ${verdict === k ? 'active' : ''}`} onClick={() => setV(k)}>{label}</button>
        ))}
      </div>

      <p className="muted sm exl-rule" data-testid="exl-rule">
        The answer compares Shopify with <b>all the pairs we hold</b> of that shoe and size (old stock and received stock together),
        because Shopify’s number covers both. The old-stock count is shown beside it. Shopify’s number is what is for sale on active listings.
      </p>

      <div className="exl-bar">
        <label className="loc-selall"><input type="checkbox" data-testid="exl-all" checked={allTicked} disabled={!checkable.length} onChange={toggleAll} /> Select all (shown)</label>
        <span className="muted sm" data-testid="exl-ticked">{sel.size} ticked</span>
        <button type="button" className="btn primary sm" data-testid="exl-check" disabled={busy || running || !sel.size} onClick={check}>
          {running ? 'Checking…' : `Check against Shopify${sel.size ? ` (${sel.size})` : ''}`}
        </button>
        <button type="button" className="btn ghost sm" disabled={busy} onClick={csv}>Download CSV</button>
        <span className="exl-total muted sm" data-testid="exl-total">{data ? `${data.total} ${data.total === 1 ? 'shoe' : 'shoes'} · ${data.totalPairs} ${data.totalPairs === 1 ? 'pair' : 'pairs'}` : ''}</span>
      </div>

      {run && (run.status === 'running' || run.status === 'stopped') && (
        <div className={`exl-run ${run.status}`} role="status" data-testid="exl-run">
          {run.status === 'running'
            ? <>Checking against Shopify: <b>{run.done} of {run.total}</b> done{run.failed ? ` · ${run.failed} could not be checked` : ''}.</>
            : <>The check stopped at <b>{run.done} of {run.total}</b>. <button type="button" className="btn sm" disabled={busy} onClick={() => startCheck({ resume: run.id })}>Check the rest</button></>}
        </div>
      )}
      {error && <div className="error mt">{error}</div>}
      {notice && !error && <div className="notice mt">{notice}</div>}

      {!data ? <p className="muted mt">Loading…</p> : !groups.length ? (
        <p className="muted mt">{q || loc || verdict ? 'No old stock matches.' : 'No old stock has been counted in yet.'}</p>
      ) : (
        <div className="exl-list">
          {groups.map((g) => {
            const c = g.check;
            const fam = c ? FAMILIES[c.rollup] : null;
            return (
              <div className={`exl-row ${c ? `v-${c.rollup}` : ''}`} key={g.key || '~nosku'} data-sku={g.sku}>
                <div className="exl-head">
                  <input type="checkbox" aria-label={`Select ${g.sku || 'no SKU'}`} disabled={!g.key} checked={!!g.key && sel.has(g.key)} onChange={() => toggle(g.key)} />
                  <ShoeThumb url={g.photo_url} size={46} />
                  <div className="exl-main">
                    <div className="exl-name">{g.name || '—'}</div>
                    <div className="muted sm">
                      <span className="vin">{g.sku || 'No SKU on file'}</span> · <b data-testid="exl-pairs">{g.pairs}</b> {g.pairs === 1 ? 'pair' : 'pairs'}
                      {g.sites.length > 0 && <> · {g.sites.map(inboundSiteLabel).join(', ')}</>}
                    </div>
                    <div className="exl-sizes">
                      {[...g.sizes].sort((a, b) => compareSizes(a.size, b.size)).map((z) => (
                        <span className="loc-size-chip" key={z.size || '?'}>{z.size ? `US ${z.size}` : 'No size'} × {z.n}</span>
                      ))}
                    </div>
                    <div className="muted sm">Last counted {when(g.last_at)}{g.last_by ? ` by ${g.last_by}` : ''}</div>
                  </div>
                  <div className="exl-verdict">
                    {c ? (
                      <>
                        <span className={`exl-chip ${fam.tone}`} data-testid="exl-rollup">{c.rollup === 'error' ? 'Could not check' : c.summary}</span>
                        <span className="muted sm">checked {when(c.checked_at)}{c.checked_by ? ` by ${c.checked_by}` : ''}</span>
                      </>
                    ) : <span className="muted sm">{g.key ? 'Not checked yet' : 'Cannot be checked without a SKU'}</span>}
                  </div>
                </div>
                {c && c.rollup === 'error' && <div className="exl-err">Shopify could not be read for this shoe, so nothing is known about it yet. {c.error}</div>}
                {c && c.rollup !== 'error' && c.sizes.length > 0 && (
                  <table className="exl-table">
                    <thead><tr><th>Size</th><th>Old stock</th><th>All we hold</th><th>Shopify</th><th>Answer</th></tr></thead>
                    <tbody>
                      {c.sizes.map((z) => (
                        <tr key={z.size || '?'} data-verdict={z.code}>
                          <td>{z.size ? `US ${z.size}` : 'No size'}</td><td>{z.old}</td><td>{z.all}</td><td>{z.shopify}</td>
                          <td><span className={`exl-chip ${toneOf(z)}`}>{z.text}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
      {data && groups.length < data.total && (
        <div className="loc-loose-more">
          <span className="muted sm">Showing {groups.length} of {data.total}</span>
          <button type="button" className="btn sm ghost" onClick={() => load(groups.length + PAGE)}>Show {Math.min(PAGE, data.total - groups.length)} more</button>
        </div>
      )}
    </div>
  );
}
