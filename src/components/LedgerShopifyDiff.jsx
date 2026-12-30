// Order Ledger → "Our count against Shopify's" (docs/context/order-ledger.md).
// Every shoe + size where the quantity Shopify offers for sale is not our Available
// (On hand − Committed). It only SHOWS the differences: nothing is written to Shopify and no
// pair is changed. Shopify's side is the stored copy the Shopify Listings feature keeps, so the
// section says how old that copy is and lets an admin ask for a new reading.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime, estToday } from '../lib/format.js';
import { downloadCSV } from '../lib/csv.js';
import { DIFF_FILTERS, DIFF_FILTER_WORDS, diffFilterOf, diffCsv } from '../lib/ledgerShopifyDiff.js';

const at = (t) => (t ? `${estDate(t)} ${estTime(t)} EST` : '');
const n = (v) => Number(v || 0).toLocaleString('en-US');
const sizes = (v) => `${n(v)} size${v === 1 ? '' : 's'}`;
const pairs = (v) => `${n(v)} pair${v === 1 ? '' : 's'}`;
const OLD_MS = 2 * 3_600_000;   // older than this, the figures are called old

/** "3 hours", "2 days" — how long ago, in words (a length of time, so no time zone is involved). */
export function ageWords(ms) {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return 'less than a minute';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'}`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `${d} days`;
}

// How old Shopify's figures are, and what to do when they are old.
function ShopifyAge({ s, canRefresh, busy, onRefresh }) {
  const age = s.readAt ? Date.now() - new Date(s.readAt).getTime() : null;
  const old = age != null && age > OLD_MS;
  return (
    <div data-testid="lsd-age">
      <p className="mt">
        {!s.readAt ? 'Shopify\u2019s quantities have never been read on this server, so the list below has nothing from Shopify to compare with.'
          : `Shopify\u2019s quantities were last read in full on ${at(s.readAt)}, ${ageWords(age)} ago.`}{' '}
        {s.watching ? 'The server reads all of Shopify every 30 minutes, and it takes in each change Shopify sends in between.'
          : 'This server does not read Shopify by itself. Only the production server does, every 30 minutes.'}
      </p>
      {old && !s.running && <div className="error mt" role="alert">These figures are {ageWords(age)} old, so the list below can be wrong. Read Shopify again before you act on a row.</div>}
      {s.failed && <div className="error mt" role="alert">The last reading of Shopify failed, so the list uses the reading before it. Shopify said: {s.failed}</div>}
      {s.truncated && <div className="error mt" role="alert">The last reading did not reach every Shopify listing, so some sizes can be missing from the list.</div>}
      {s.running && <p className="muted sm">The server is reading Shopify now. This takes about a minute, and the list loads again by itself when it is done.</p>}
      {canRefresh && !s.running && (
        <p>
          <button type="button" className="btn ghost sm" disabled={busy} onClick={onRefresh}>Read Shopify again</button>{' '}
          <span className="muted xs">This only reads Shopify. It changes nothing there.</span>
        </p>
      )}
    </div>
  );
}

function Row({ r, adminStore }) {
  const more = r.diff > 0;
  return (
    <tr data-testid="lsd-row" data-kind={r.kind}>
      <td>{r.name || r.sku}<div className="muted xs">{r.sku}</div></td>
      <td>{r.size}</td>
      <td>{r.on_hand}</td>
      <td>{r.committed}</td>
      <td><b>{r.available}</b></td>
      <td><b>{r.shopify}</b></td>
      <td><b className={more ? 'iix-bad' : ''}>{more ? `+${r.diff}` : r.diff}</b><div className="muted xs">{DIFF_FILTER_WORDS[r.kind]}</div></td>
      <td>
        {r.reason}
        {adminStore && r.product && (
          <div className="xs" style={{ marginTop: 6 }}><a style={{ color: 'var(--primary)' }} href={`https://admin.shopify.com/store/${adminStore}/products/${r.product}`} target="_blank" rel="noreferrer">Open this listing on Shopify</a></div>
        )}
      </td>
    </tr>
  );
}

export function LedgerShopifyDiff({ onSignOut, onGuide }) {
  const [filterRaw, setFilter] = useQueryParam('diff', '');
  const [q, setQ] = useQueryParam('dq', '');
  const [typed, setTyped] = useState(q);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [actErr, setActErr] = useState('');   // a button that did not go through (the next good load must not wipe it)
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const filter = diffFilterOf(filterRaw);

  const fail = (x) => { if (x.unauthorized) return onSignOut?.(); return setErr(x.message); };
  async function load(f = filter, search = q) {
    const mine = ++asked.current;
    try {
      const r = await api.orderLedgerDiff({ filter: f, q: search });
      if (mine === asked.current) { setData(r); setErr(''); }
      return r;
    } catch (x) { if (mine === asked.current) fail(x); return null; }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // While the server reads Shopify, look again every 5 seconds until it is done.
  const running = !!data?.shopify?.running;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => load(), 5000);
    return () => clearInterval(t);
  }, [running, filter, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (f) => { setFilter(f === 'all' ? '' : f); load(f, q); };
  const search = (e) => { e.preventDefault(); const s = typed.trim(); setQ(s); load(filter, s); };
  async function refresh() {
    setBusy(true); setActErr('');
    try { await api.shopifyListingsCheck(); } catch (x) { if (x.unauthorized) { setBusy(false); return onSignOut?.(); } setActErr(`Shopify was not read again. ${x.message || ''}`.trim()); }
    // The reading starts in the background: give it a moment to say "running", then follow it.
    await new Promise((r) => setTimeout(r, 1200));
    await load();
    setBusy(false);
  }
  async function download() {
    setBusy(true); setActErr('');
    try {
      const r = await api.orderLedgerDiff({ filter, q, all: true });
      downloadCSV(`our-count-against-shopify-${filter.replace(/_/g, '-')}-${estToday()}.csv`, diffCsv(r.rows));
    } catch (x) { if (x.unauthorized) onSignOut?.(); else setActErr(`The CSV was not made. ${x.message || ''}`.trim()); } finally { setBusy(false); }
  }

  const t = data?.totals;
  const k = data?.skipped;
  const notCompared = k ? [
    k.noStyle > 0 && `${n(k.noStyle)} Shopify listing size${k.noStyle === 1 ? '' : 's'} whose title shows no style code we know (${pairs(k.noStylePairs)} for sale)`,
    k.noSize > 0 && `${n(k.noSize)} Shopify listing size${k.noSize === 1 ? '' : 's'} with no size number (${pairs(k.noSizePairs)} for sale)`,
    k.ourNoSize > 0 && `${pairs(k.ourNoSize)} of ours whose size has no number`,
  ].filter(Boolean) : [];

  // What the "?" guide of the page needs to know (src/lib/help/orderLedgerPage.js). Plain values only.
  const sh = data?.shopify;
  const shAge = sh?.readAt ? Date.now() - new Date(sh.readAt).getTime() : null;
  const guideJson = JSON.stringify({
    loaded: !!data, error: !!err, actError: !!actErr, running: !!sh?.running, never: !!data && !sh?.readAt,
    stale: !!data && ((shAge != null && shAge > OLD_MS && !sh?.running) || !!sh?.failed || !!sh?.truncated),
    differ: t?.differ || 0, count: data?.count || 0, narrowed: !!q || filter !== 'all',
  });
  useEffect(() => { onGuide?.(JSON.parse(guideJson)); }, [guideJson]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="card" data-testid="ledger-shopify-diff">
      <h3>Our count against Shopify&rsquo;s</h3>
      <p className="muted sm">Every sales channel sells from Shopify&rsquo;s quantity. This list shows each shoe and size where the quantity Shopify offers for sale is not our Available, which is On hand less Committed. Where Shopify shows more, a pair can be sold that we do not have. Where Shopify shows less, we hold pairs that nobody can buy. The list only shows the differences. Nothing is changed on Shopify, and no pair is changed.</p>
      {actErr && <div className="error mt" role="alert" data-testid="lsd-act-error">{actErr} <button type="button" className="btn ghost sm" onClick={() => setActErr('')}>OK</button></div>}
      {err && <div className="error mt" role="alert" data-testid="lsd-error">{err}{data ? ' The list below may be out of date.' : ''} <button type="button" className="btn ghost sm" onClick={() => load()}>↻ Try again</button></div>}
      {!data ? (!err && <p className="muted" data-testid="lsd-loading">Comparing our count with Shopify&rsquo;s…</p>) : (
        <>
          {!data.start && (
            <div className="error mt" role="alert" data-testid="lsd-dormant">
              The order ledger has not started, so Committed is 0 for every shoe. Shopify has already taken its open orders off its quantities. A row where Shopify shows less can therefore be a pair that is on an order and waits to ship, and it does not need fixing. Rows where Shopify shows more are real either way.
            </div>
          )}
          <ShopifyAge s={data.shopify} canRefresh={data.canRefresh} busy={busy} onRefresh={refresh} />
          <p data-testid="lsd-totals">
            {t.differ === 0 ? `All ${sizes(t.compared)} that could be compared are the same on both sides.` : (
              <>
                Of {sizes(t.compared)} compared, {n(t.differ)} differ.{' '}
                <b>Shopify shows more than we can sell in {sizes(t.more.sizes)} ({pairs(t.more.pairs)}).</b>{' '}
                {t.only_shopify.sizes > 0 && `In ${n(t.only_shopify.sizes)} of those sizes (${pairs(t.only_shopify.pairs)}) we have no pair on hand at all. `}
                Shopify shows less than we can sell in {sizes(t.less.sizes)} ({pairs(t.less.pairs)}).{' '}
                {t.not_on_shopify.sizes > 0 && `${n(t.not_on_shopify.sizes)} of those sizes (${pairs(t.not_on_shopify.pairs)}) ${t.not_on_shopify.sizes === 1 ? 'is' : 'are'} not on Shopify at all.`}
              </>
            )}
          </p>
          {notCompared.length > 0 && <p className="muted sm">These could not be compared and are not in the list: {notCompared.join('; ')}.</p>}
          <div className="seg" style={{ flexWrap: 'wrap' }} role="group" aria-label="Which differences to show" data-testid="lsd-filters">
            {DIFF_FILTERS.map((f) => (
              <button key={f} type="button" className={`seg-btn${filter === f ? ' on' : ''}`} aria-pressed={filter === f} data-testid={`lsd-filter-${f}`} onClick={() => pick(f)}>
                {DIFF_FILTER_WORDS[f]}<span className="seg-n">{n(f === 'all' ? t.differ : t[f].sizes)}</span>
              </button>
            ))}
          </div>
          <form className="iix-filters" onSubmit={search} data-testid="lsd-search">
            <input className="input iix-search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search this list by SKU or shoe name" aria-label="Search this list by SKU or shoe name" />
            <button className="btn primary">Search</button>
            {q && <button type="button" className="btn ghost" onClick={() => { setTyped(''); setQ(''); load(filter, ''); }}>Clear the search</button>}
            <button type="button" className="btn ghost" disabled={busy || data.count === 0} onClick={download}>Download this list as a CSV</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => load()}>Load the list again</button>
          </form>
          {data.count === 0 ? <p className="muted mt" data-testid="lsd-empty">{q ? `No difference matches "${q}" with this filter.` : 'There is no difference of this kind.'}</p> : (
            <>
              <p className="muted sm mt" data-testid="lsd-count">
                {data.rows.length < data.count
                  ? `The first ${n(data.rows.length)} of ${sizes(data.count)} (${pairs(data.pairs)}) are shown, the largest first. Search for a SKU to narrow the list, or download the CSV to get every row.`
                  : `${sizes(data.count)} (${pairs(data.pairs)}) ${data.count === 1 ? 'is' : 'are'} shown. Where Shopify shows more comes first, the largest first.`}
              </p>
              <div className="bc-scroll">
                <table className="table iix-table" data-testid="lsd-table">
                  <thead><tr><th>Shoe</th><th>Size</th><th>On hand</th><th>Committed</th><th>Available</th><th>Shopify</th><th>Difference</th><th>What it means and what to do</th></tr></thead>
                  <tbody>{data.rows.map((r) => <Row key={r.id} r={r} adminStore={data.adminStore} />)}</tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
