// eBay Sync (PH + admin) — the front end of our own replacement for the DPL Shopify <-> eBay
// app (docs/ebay-sync-plan.md). Overview says plainly who writes what today; the rest mirror
// DPL's tabs so staff recognise them. Every write has its own switch (Off / Test / Live) and
// there is one kill switch. Reading is for everyone on the PH team; changing anything is for
// an admin or "Connect integrations" (server enforces it too).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FormModal } from '../components/common.jsx';
import { api } from '../api.js';
import { hasPriv } from '../lib/constants.js';
import { useLive } from '../hooks.js';
import { useQueryParam, writeParam } from '../lib/urlstate.js';
import { PH_DATETIME } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { EBAY_SYNC_HELP, EBAY_SYNC_VIEW_HELP, ebaySyncHelpKey, ebaySyncTour } from '../lib/help/ebaySync.js';

const LIVE_TABLES = ['ebay_sync_links', 'ebay_sync_products', 'ebay_sync_log', 'ebay_sync_queue', 'app_settings', 'ebay_sync_overrides'];
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const when = (iso) => (iso ? `${PH_DATETIME.format(new Date(iso))} EST` : '—');
const money = (n) => (n == null || n === '' ? '—' : `$${Number(n).toFixed(2)}`);
const human = (k) => { const s = String(k || '').replace(/[_-]+/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : ''; };

// The six writers. `key` is the switch name in settings.switches.
const PARTS = [
  { key: 'stock', label: 'Stock', what: 'Shopify stock to eBay', pass: 'queue' },
  { key: 'price', label: 'Price', what: 'Shopify price to eBay', pass: 'reconcile' },
  { key: 'content', label: 'Content', what: 'Title, description, photos, sizes', pass: 'content' },
  { key: 'create', label: 'New listings', what: 'List new Shopify shoes on eBay', pass: 'create' },
  { key: 'end', label: 'End listings', what: 'End eBay listings when the shoe is gone', pass: 'queue' },
];
const PASSES = [['queue', 'Queue (stock + ending)'], ['reconcile', 'Full check'], ['content', 'Content check'], ['create', 'New listings check']];

const MODE_WORDS = {
  off: 'Off',
  shadow: 'Test mode: recording only, DPL is still writing',
  live: 'Live: we write this',
};
const modeWords = (m) => MODE_WORDS[m] || 'Off';
const MODE_BUTTONS = [['off', 'Off'], ['shadow', 'Test'], ['live', 'Live']];

// What turning a part Live really changes — shown in the confirm, in plain words.
const LIVE_EFFECT = {
  stock: 'We will send Shopify quantities to eBay.',
  price: 'We will send prices to eBay (listings with a price lock or one of our own reprices keep their price).',
  content: 'We will change titles, descriptions, photos and sizes on live eBay listings.',
  create: 'We will put new Shopify shoes on eBay as real listings.',
  end: 'We will end eBay listings when the shoe is gone from Shopify. A duplicate listing (same SKU as another listing) that has to be held at 0 on every size will also end.',
};

const useNarrow = () => {
  const q = '(max-width: 767px)';
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setN(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return n;
};

function Thumb({ src, alt }) {
  const [bad, setBad] = useState(false);
  return src && !bad
    ? <img className="ebl-thumb" src={src} alt={alt || ''} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
    : <span className="ebl-thumb ebl-thumb-empty" aria-hidden="true" />;
}

// The "?" guide of the Sync tab (docs/context/page-guide.md). Only one section is on screen at a
// time, and each section mounts this once with what IT shows. Two readers: an admin / "Connect
// integrations" account changes things, everyone else on the PH team only reads.
function SyncGuide({ canEdit, top, s, closeSignal = 0 }) {
  return <PageGuide name="eBay · Sync" help={canEdit ? EBAY_SYNC_HELP : EBAY_SYNC_VIEW_HELP} fallback="overview" closeSignal={closeSignal}
    tour={(k) => ebaySyncTour(k, canEdit)} helpKey={ebaySyncHelpKey({ loaded: true, topError: !!top?.error, kill: !!top?.kill, ...s })} />;
}
const listGuide = (st, q) => ({ listError: !!st.err && !st.data, listLoading: !st.data && !st.err, rows: st.rows.length, q: !!String(q || '').trim() });

// Desktop: a table. Phone: one card per row (no sideways scrolling). `cols` = [{ h, cell(row), primary }].
function DataList({ rows, cols, rowKey, narrow, label }) {
  if (narrow) {
    return (
      <div className="esy-cards" aria-label={label}>
        {rows.map((r) => (
          <div className="esy-rc" key={rowKey(r)}>
            <div className="esy-rc-top">
              {cols.filter((c) => c.thumb).map((c) => <div className="esy-rc-thumb" key={c.h}>{c.cell(r)}</div>)}
              {cols.filter((c) => c.primary).map((c) => <div className="esy-rc-main" key={c.h}>{c.cell(r)}</div>)}
            </div>
            {cols.filter((c) => !c.primary && !c.thumb).map((c) => {
              const v = c.cell(r);
              if (v == null || v === false || v === '') return null;
              return <div className="esy-rc-row" key={c.h}><span className="esy-rc-k">{c.h}</span><span className="esy-rc-v">{v}</span></div>;
            })}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="ap-tablewrap">
      <table className="table esy-table" aria-label={label}>
        <thead><tr>{cols.map((c) => <th key={c.h}>{c.h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={rowKey(r)}>{cols.map((c) => <td key={c.h}>{c.cell(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// One paged read. Never shows zeros on a failure: `err` is set and `data` stays null until a read works.
function usePaged(fetcher, deps, onSignOut) {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const size = useRef(0);
  const seq = useRef(0);
  const key = JSON.stringify(deps);
  const lastKey = useRef(key);
  // A new filter or search starts again from the first page.
  useEffect(() => { if (lastKey.current !== key) { lastKey.current = key; setOffset(0); setData(null); } }, [key]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    try {
      const r = await fetcher(offset);
      if (my !== seq.current) return;
      if (offset === 0) size.current = (r.rows || []).length;
      setData(r); setErr('');
    } catch (e) {
      if (my !== seq.current) return;
      if (e.unauthorized) onSignOut(); else setErr(e.message || 'Could not load.');
    } finally { if (my === seq.current) setLoading(false); }
  }, [fetcher, offset, onSignOut]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true);
  useEffect(() => { setLoading(true); load(); first.current = false; }, [load, key, offset]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(LIVE_TABLES, load, { mount: false });
  const rows = data?.rows || [];
  const pager = {
    offset, total: data?.total ?? rows.length, count: rows.length,
    prev: () => setOffset(Math.max(0, offset - (size.current || rows.length || 50))),
    next: () => setOffset(offset + rows.length),
  };
  return { data, rows, err, loading, reload: load, pager };
}

function Pager({ p, label }) {
  if (!p.total || (p.offset === 0 && p.offset + p.count >= p.total)) return null;
  return (
    <div className="batch-pager">
      <button type="button" className="btn ghost sm" disabled={p.offset <= 0} onClick={p.prev}>← Prev</button>
      <span className="muted sm batch-pager-at">{fmt(p.offset + 1)}–{fmt(p.offset + p.count)} of {fmt(p.total)} {label}</span>
      <button type="button" className="btn ghost sm" disabled={p.offset + p.count >= p.total} onClick={p.next}>Next →</button>
    </div>
  );
}

// loading / error / empty wrapper so every list says the same thing the same way.
function Body({ st, empty, children }) {
  if (st.err && !st.data) return <div className="error mt" role="alert" data-testid="esy-list-failed">Could not load this: {st.err} <button type="button" className="btn ghost sm" onClick={() => { st.reload(); }}>Try again</button></div>;
  if (!st.data) return <p className="muted mt" data-testid="esy-list-loading">Loading…</p>;
  return (
    <>
      {st.err && <div className="error mt" role="alert">Could not refresh: {st.err}</div>}
      {st.rows.length === 0 ? <p className="muted mt" data-testid="esy-empty">{empty}</p> : children}
    </>
  );
}

function SubTabs({ items, value, onChange, counts }) {
  return (
    <div className="seg sm esy-sub">
      {items.map(([k, label]) => (
        <button key={k} type="button" className={`seg-btn${value === k ? ' on' : ''}`} aria-pressed={value === k} onClick={() => onChange(k)}>
          {label}{counts && counts[k] != null && <> <span className="seg-n" aria-hidden="true">{fmt(counts[k])}</span></>}
        </button>
      ))}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }) {
  return <input type="search" className="input esy-search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />;
}

const sizesText = (s) => (Array.isArray(s) ? s.join(', ') : s == null ? '' : String(s));

// ---------- Overview ----------
const COUNT_WORDS = { no_shopify: 'Not in Shopify', linked: 'Sizes linked', queue: 'Waiting to send' };

// "eBay has more than Shopify": the oversell risk in one line, with what the sync is doing about duplicates.
const OVER_WORDS = [['stock', 'eBay is simply higher'], ['duplicate', 'Same SKU on more than one listing'], ['no_shopify', 'SKU not in Shopify'], ['no_sku', 'No Custom label']];
function OversellCard({ o, stockMode, onSee }) {
  if (!o) return null;
  const over = o.sizes > 0;
  const need = o.dup_need_person || [];
  return (
    <div className={`card esy-over${over ? ' on' : ''}`} data-oversell={over ? 'over' : 'ok'}>
      <div className="esy-head">
        <h3 className="er-step-title">eBay has more than Shopify?</h3>
        {over && <button type="button" className="btn ghost sm" onClick={onSee}>See the sizes</button>}
      </div>
      {over ? (
        <>
          <p className="esy-over-line" role="status"><b>{fmt(o.pairs)}</b> pair{o.pairs === 1 ? '' : 's'} more on eBay than in Shopify <span className="muted">· {fmt(o.sizes)} size{o.sizes === 1 ? '' : 's'} on {fmt(o.listings)} listing{o.listings === 1 ? '' : 's'}</span></p>
          <ul className="esy-list esy-over-why">
            {OVER_WORDS.filter(([k]) => o.by?.[k] > 0).map(([k, label]) => <li key={k} data-over-why={k}><b>{fmt(o.by[k])}</b> {label}</li>)}
          </ul>
        </>
      ) : <p className="esy-over-line" role="status"><span className="ebl-ok">✓ No.</span> No size on eBay offers more pairs than Shopify holds.</p>}
      {o.dup_shared > 0 && <p className="muted sm" data-dup-shared>{fmt(o.dup_shared)} SKU{o.dup_shared === 1 ? ' is' : 's are'} on more than one listing. {stockMode === 'live' ? 'They share Shopify’s number: one listing keeps it, the others are held at 0.' : 'Once Stock is Live they share Shopify’s number: one listing keeps it, the others are held at 0.'}</p>}
      {need.length > 0 && <p className="warn-text sm" data-dup-person>Needs a person: {need.map((id) => `#${id}`).join(', ')}. Holding {need.length === 1 ? 'this duplicate listing' : 'these duplicate listings'} at 0 would end {need.length === 1 ? 'it' : 'them'}, and End listings is not Live. End the extra listing by hand (Shopify Products → Needs Attention).</p>}
      {o.no_sku_sizes > 0 && <p className="muted sm" data-no-sku>{fmt(o.no_sku_sizes)} eBay size{o.no_sku_sizes === 1 ? ' has' : 's have'} no Custom label, so {o.no_sku_sizes === 1 ? 'it' : 'they'} cannot be matched to Shopify.</p>}
      <p className="muted xs">Counted from the last full check{o.checkedAt ? ` (${when(o.checkedAt)})` : ''} and every stock change since.</p>
    </div>
  );
}

function Overview({ st, canEdit, onRun, busy, onSeeOver }) {
  const sw = st.settings?.switches || {};
  const passes = st.passes || {};
  const handover = st.handover || [];
  const counts = st.counts && typeof st.counts === 'object' ? Object.entries(st.counts).filter(([, v]) => typeof v === 'number') : [];
  const facts = st.facts && typeof st.facts === 'object' ? Object.entries(st.facts) : [];
  const b = st.budget;
  return (
    <>
      <OversellCard o={st.oversell} stockMode={sw.stock} onSee={onSeeOver} />
      <div className="card" data-guide="esy-parts">
        <h3 className="er-step-title">Who is writing what today</h3>
        <p className="muted sm">Two systems writing the same thing fight each other, so each part has its own switch. DPL keeps running until a part is proven.</p>
        <p className="sm" data-orders-note><b>Orders:</b> DPL brings eBay orders into Shopify. This page doesn't touch orders.</p>
        <div className="esy-parts">
          {PARTS.map((p) => {
            const m = sw[p.key] || 'off';
            return (
              <div className={`esy-part ${m}`} key={p.key} data-part={p.key}>
                <div className="esy-part-name">{p.label}<span className="muted xs"> · {p.what}</span></div>
                <div className="esy-part-state">{modeWords(m)}</div>
                {p.key === 'stock' && m !== 'off' && st.counts?.created_stock_live > 0 && <div className="muted xs" data-created-live>Live for the {st.counts.created_stock_live} listings we created</div>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <h3 className="er-step-title">Connections</h3>
        <ul className="esy-list">
          <li>{st.ebay?.connected ? <span className="ebl-ok">● eBay connected{st.ebay.user ? <> as <b>{st.ebay.user}</b></> : ''}</span> : <span className="error">● eBay is not connected. Connect it on the eBay page.</span>}</li>
          <li>
            {b ? (
              <>Trading API calls today: <b>{fmt(b.used)}</b> of {fmt(b.limit)}{b.resetAt ? <span className="muted"> · resets {when(b.resetAt)}</span> : ''}
                <div className="esy-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, b.limit ? (b.used / b.limit) * 100 : 0)}%` }} /></div></>
            ) : <span className="muted">Trading API budget: not reported</span>}
          </li>
        </ul>
      </div>

      <div className="card" data-guide="esy-runs">
        <div className="esy-head">
          <h3 className="er-step-title">Last runs</h3>
        </div>
        {passes.reconcile?.aborted && (
          <div className="error" data-aborted>
            <p className="sm">The full check stopped and changed nothing: {passes.reconcile.aborted.why}</p>
            {passes.reconcile.aborted.shrank && canEdit && (
              <>
                <p className="sm">If that drop is real, for example after a bulk clean-up, accept the new counts and the check will carry on.</p>
                <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => onRun('reconcile', { acceptCounts: true })}>Accept the new counts</button>
              </>
            )}
          </div>
        )}
        <ul className="esy-list">
          {PASSES.map(([k, label]) => {
            const r = passes[k];
            return (
              <li key={k} data-pass={k}>
                <b>{label}</b>{' '}
                {!r || !r.at ? <span className="muted">{k === 'queue' ? 'nothing waiting' : 'has not run yet'}</span>
                  : <>{r.ok === false ? <span className="error">failed</span> : <span className="ebl-ok">ok</span>} <span className="muted">{when(r.at)}</span>{r.note ? <span className={r.ok === false ? 'error' : 'muted'}> · {r.note}</span> : ''}</>}
                {canEdit && <button type="button" className="btn ghost sm esy-run" disabled={!!busy} onClick={() => onRun(k)}>{busy === k ? 'Starting…' : 'Run now'}</button>}
              </li>
            );
          })}
        </ul>
      </div>

      {counts.length > 0 && (
        <div className="card">
          <h3 className="er-step-title">Counts</h3>
          <div className="esy-counts">{counts.map(([k, v]) => <div key={k}><b>{fmt(v)}</b><span className="muted xs">{COUNT_WORDS[k] || human(k)}</span></div>)}</div>
        </div>
      )}

      <div className="card" data-guide="esy-handover">
        <h3 className="er-step-title">Ready to hand over from DPL?</h3>
        {handover.length === 0 ? <p className="muted sm">No checks reported yet.</p> : (
          <ul className="esy-list esy-hand">
            {handover.map((h) => (
              <li key={h.key} data-ok={h.ok ? '1' : '0'}>
                <span className={h.ok ? 'ebl-ok' : 'warn-text'} aria-label={h.ok ? 'Done' : 'Not yet'}>{h.ok ? '✓' : '○'}</span> <b>{h.label}</b>
                {h.detail && <div className="muted sm">{h.detail}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {facts.length > 0 && (
        <div className="card">
          <h3 className="er-step-title">Facts</h3>
          <dl className="esy-facts">{facts.map(([k, v]) => <React.Fragment key={k}><dt>{human(k)}</dt><dd>{typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v)}</dd></React.Fragment>)}</dl>
        </div>
      )}
    </>
  );
}

// ---------- Edit for eBay (eBay-only title / description / photos) ----------
const TITLE_MAX = 80;
const unesc = (t) => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// A description we saved from plain text (<p>line</p>…) goes back into the box as plain lines; real HTML stays as it is.
const toPlain = (html) => {
  const h = String(html || '').trim();
  if (!h) return '';
  return /^(<p>[^<]*<\/p>)+$/.test(h) ? h.replace(/^<p>|<\/p>$/g, '').split('</p><p>').map(unesc).join('\n') : h;
};
const urlLines = (t) => String(t || '').split(/[\s,]+/).map((u) => u.trim()).filter(Boolean);

function EbayEditModal({ row, onClose, onDone, onSignOut }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [pics, setPics] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  useEffect(() => {
    let on = true;
    api.ebaySyncEditInfo(row.shopify_product_id).then((r) => {
      if (!on) return;
      setInfo(r);
      setTitle(r.saved?.title || r.defaults?.title || '');
      setDesc(r.saved?.description ? toPlain(r.saved.description) : (r.defaults?.description || ''));
      setPics((r.saved?.pictures || []).join('\n'));
    }).catch((e) => { if (e.unauthorized) onSignOut(); else if (on) setErr(e.message || 'Could not read this shoe.'); });
    return () => { on = false; };
  }, [row.shopify_product_id, onSignOut]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  const list = urlLines(pics);
  const len = title.trim().length;
  const finder = info?.imageFinder || [];
  async function save(e) {
    e?.preventDefault?.();
    if (busy) return;
    setBusy('save'); setErr(''); setResult(null);
    try { setResult(await api.ebaySyncEditSave(row.shopify_product_id, { title: title.trim(), description: desc, pictures: list })); onDone(); }
    catch (e2) { if (e2.unauthorized) onSignOut(); else setErr(e2.message || 'That did not save.'); }
    finally { setBusy(''); }
  }
  async function clear() {
    setBusy('clear'); setErr(''); setResult(null);
    try { setResult({ ...(await api.ebaySyncEditClear(row.shopify_product_id)), cleared: true }); setInfo((i) => ({ ...i, saved: null })); onDone(); }
    catch (e2) { if (e2.unauthorized) onSignOut(); else setErr(e2.message || 'That did not go through.'); }
    finally { setBusy(''); }
  }
  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <form className="modal form-modal esy-edit" role="dialog" aria-modal="true" aria-label="Edit for eBay" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <h3 className="modal-title">Edit for eBay</h3>
        <p className="esy-edit-shoe">{row.title}</p>
        <div className="notice esy-edit-note" data-ebay-only>Changes eBay only. Shopify keeps its own title/description/photos.</div>
        {!info && !err && <p className="muted mt">Loading…</p>}
        {info && (
          <div className="form-modal-fields">
            <label className="form-modal-label">
              <span>eBay title <b className={`esy-count${len > TITLE_MAX ? ' over' : ''}`} data-count>{len}/{TITLE_MAX}</b></span>
              <input className="input" value={title} disabled={!!busy} onChange={(e) => setTitle(e.target.value)} aria-label="eBay title" />
              <i className="form-modal-hint">Shopify’s title ({String(info.shopify?.title || '').length} characters): {info.shopify?.title}</i>
              {len > TITLE_MAX && <i className="form-modal-hint error">eBay allows {TITLE_MAX} characters. Take out {len - TITLE_MAX}.</i>}
            </label>
            <label className="form-modal-label">
              <span>eBay description</span>
              <textarea className="input" rows={4} value={desc} disabled={!!busy} onChange={(e) => setDesc(e.target.value)} aria-label="eBay description" />
              <i className="form-modal-hint">Plain text is fine. {info.shopify?.description ? 'Leave it empty to use Shopify’s description.' : 'Shopify has no description for this shoe.'}</i>
            </label>
            <div className="form-modal-label">
              <span>eBay photos (one web address per line, up to 12)</span>
              <textarea className="input esy-edit-urls" rows={3} value={pics} disabled={!!busy} onChange={(e) => setPics(e.target.value)} aria-label="eBay photos" placeholder="https://…" />
              <div className="esy-edit-picbtns">
                <button type="button" className="btn ghost sm" disabled={!!busy || !finder.length} onClick={() => setPics(finder.slice(0, 12).map((p) => p.url).join('\n'))} data-finder>
                  {finder.length ? `Use Image Finder photos (${Math.min(12, finder.length)})` : `No Image Finder photos for ${info.shopify?.style || 'this style code'}`}
                </button>
                {list.length > 0 && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setPics('')}>Use Shopify’s photos</button>}
              </div>
              <i className="form-modal-hint">
                {!finder.length && <>Make them on the Image Finder page first, or paste photo addresses. </>}
                {list.length ? `${list.length} photo${list.length === 1 ? '' : 's'} for eBay.` : `Empty = Shopify’s photos (${(info.shopify?.pictures || []).length}).`}
              </i>
              {list.length > 0 && <div className="esy-edit-thumbs">{list.slice(0, 12).map((u) => <Thumb key={u} src={u} alt="" />)}</div>}
            </div>
          </div>
        )}
        {err && <div className="error mt" role="alert">{err}</div>}
        {result && (
          <div className={`mt ${result.checkError || result.issues?.length ? 'error' : 'notice'}`} role="status" data-edit-result>
            {result.cleared ? 'Back to Shopify’s own title, description and photos. ' : 'Saved for eBay. '}
            {result.checkError ? `eBay could not be asked: ${result.checkError}`
              : result.issues?.length ? <>eBay would still refuse it:<ul className="esy-issues">{result.issues.map((i, n) => <li key={`${i.code}-${n}`}><b>{i.message}</b>{i.fix && <div className="esy-fix">{i.fix}</div>}</li>)}</ul></>
                : 'Checked with eBay: nothing stops it now.'}
          </div>
        )}
        <div className="modal-actions">
          {info?.saved && <button type="button" className="btn ghost" disabled={!!busy} onClick={clear}>{busy === 'clear' ? 'Working…' : 'Use Shopify’s own again'}</button>}
          <button type="button" className="btn ghost" disabled={!!busy} onClick={onClose}>{result ? 'Close' : 'Cancel'}</button>
          <button type="submit" className="btn primary" disabled={!!busy || !info || len > TITLE_MAX}>{busy === 'save' ? 'Saving and checking…' : 'Save and check with eBay'}</button>
        </div>
      </form>
    </div>
  );
}

// ---------- End the extra listing (same SKU on two of our eBay listings) ----------
const priceSpan = (sizes) => {
  const p = sizes.map((s) => s.price).filter((n) => n != null);
  if (!p.length) return '—';
  const lo = Math.min(...p); const hi = Math.max(...p);
  return lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`;
};
function DuplicateModal({ row, onClose, onDone, onSignOut }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [endId, setEndId] = useState('');
  const [keepId, setKeepId] = useState('');
  const [lost, setLost] = useState(null);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    let on = true;
    api.ebaySyncDuplicates(row.shopify_product_id).then((r) => { if (on) setData(r); })
      .catch((e) => { if (e.unauthorized) onSignOut(); else if (on) setErr(e.message || 'Could not read the listings.'); });
    return () => { on = false; };
  }, [row.shopify_product_id, onSignOut]);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);
  const listings = data?.listings || [];
  const others = listings.filter((l) => l.item_id !== endId);
  const keep = keepId && keepId !== endId ? keepId : (others[0]?.item_id || '');
  const pick = (id) => { setEndId(id); setLost(null); setAccept(false); setErr(''); };
  async function end() {
    if (!endId || !keep || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api.ebaySyncEndDuplicate(row.shopify_product_id, endId, keep, accept);
      setDone(r?.hidden
        ? `Ended listing #${endId} on eBay. #${keep} stays. eBay had hidden #${endId} after an IP report, so its sizes could not be read: which sizes it held is unknown. Check #${keep} has every size you need. The row moves on after the next full check.`
        : `Ended listing #${endId} on eBay. #${keep} stays. The row moves on after the next full check.`);
      onDone();
    } catch (e) {
      if (e.unauthorized) onSignOut();
      else { setErr(e.message || 'That did not go through.'); if (e.data?.lost?.length) setLost(e.data.lost); }
    } finally { setBusy(false); }
  }
  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <div className="modal form-modal esy-edit" role="dialog" aria-modal="true" aria-label="End the extra listing" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">End the extra listing</h3>
        <p className="esy-edit-shoe">{row.title}</p>
        {!data && !err && <p className="muted mt">Loading…</p>}
        {data && (
          <>
            <p className="sm">
              {data.dupSkus?.length ? <>SKU <b>{data.dupSkus.join(', ')}</b> is on {listings.length} of our eBay listings. </> : 'No SKU of this shoe is on two listings any more. '}
              Pick the one to end; the other stays. Nothing is ended until you press the button.
            </p>
            <div className="esy-dups">
              {listings.map((l) => (
                <label key={l.item_id} className={`esy-dup${endId === l.item_id ? ' on' : ''}`} data-dup={l.item_id}>
                  <input type="radio" name="esy-end" checked={endId === l.item_id} disabled={busy || !!done} onChange={() => pick(l.item_id)} />
                  <div className="esy-dup-body">
                    <div><b>#{l.item_id}</b> {l.view_url && <a className="ebl-link" href={l.view_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>on eBay ↗</a>}</div>
                    <div className="muted xs">{l.title}</div>
                    <dl className="esy-dup-facts">
                      <dt>Price</dt><dd>{priceSpan(l.sizes)}</dd>
                      <dt>Started</dt><dd>{l.start_time ? when(l.start_time) : '—'}</dd>
                      <dt>Watchers</dt><dd>{l.watch_count == null ? '—' : fmt(l.watch_count)}</dd>
                      <dt>Sizes</dt><dd>{l.sizes.length} ({l.sizes.map((s) => s.size || s.sku).filter(Boolean).slice(0, 8).join(', ')}{l.sizes.length > 8 ? '…' : ''})</dd>
                    </dl>
                    {l.live === false && <div className="muted xs">eBay could not be read just now; these are from our last check.</div>}
                    {l.status && l.status !== 'Active' && <div className="warn-text xs">eBay says this listing is {String(l.status).toLowerCase()}.</div>}
                    {endId === l.item_id && <div className="error xs">This one will be ended.</div>}
                  </div>
                </label>
              ))}
            </div>
            {endId && others.length > 1 && (
              <label className="form-modal-label mt"><span>Keep</span>
                <select className="input" value={keep} disabled={busy} onChange={(e) => setKeepId(e.target.value)}>
                  {others.map((l) => <option key={l.item_id} value={l.item_id}>#{l.item_id}</option>)}
                </select>
              </label>
            )}
            {lost?.length > 0 && (
              <label className="esy-accept mt"><input type="checkbox" checked={accept} disabled={busy} onChange={(e) => setAccept(e.target.checked)} />
                <span>I understand {lost.join(', ')} go{lost.length === 1 ? 'es' : ''} off eBay with it.</span></label>
            )}
          </>
        )}
        {err && <div className="error mt" role="alert">{err}</div>}
        {done && <div className="notice mt" role="status">{done}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>{done ? 'Close' : 'Cancel'}</button>
          {!done && <button type="button" className="btn danger" disabled={busy || !endId || !keep || (lost?.length > 0 && !accept)} onClick={end}>{busy ? 'Ending…' : endId ? `End listing #${endId}` : 'Pick one to end'}</button>}
        </div>
      </div>
    </div>
  );
}

// ---------- Shopify Products ----------
// The title eBay gets: the eBay-only edit when there is one, else Shopify's.
const sentTitle = (r) => r.ebay_title || r.title;
// When eBay gets its own title, show Shopify's smaller underneath.
const ShopifyTitleNote = ({ r }) => (sentTitle(r) !== r.title ? <span className="muted xs" data-shopify-title style={{ display: 'block', marginTop: 6, overflowWrap: 'anywhere' }}>Shopify title: {r.title}</span> : null);
function ProductsTab({ st, canEdit, narrow, onSignOut, top }) {
  const [sub, setSub] = useQueryParam('ssub', 'needs_attention');
  const [q, setQ] = useQueryParam('syncq', '');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [aerr, setAerr] = useState('');
  const [editing, setEditing] = useState(null);     // row whose eBay-only edit is open
  const [dupOf, setDupOf] = useState(null);         // row whose duplicate listings are open
  const [listing, setListing] = useState(null);     // row waiting for the "List on eBay" confirm
  const fetcher = useCallback((offset) => api.ebaySyncProducts({ tab: sub, q, offset }), [sub, q]);
  const list = usePaged(fetcher, [sub, q], onSignOut);
  const [tabs, setTabs] = useState(null);
  useEffect(() => { if (list.data?.tabs) setTabs(list.data.tabs); }, [list.data]);
  const createMode = st.settings?.switches?.create || 'off';

  async function act(row, action) {
    setBusy(`${action}:${row.shopify_product_id}`); setAerr(''); setMsg('');
    try {
      const r = await api.ebaySyncProductAction(row.shopify_product_id, action);
      setMsg(action === 'verify' ? `Asked eBay about “${sentTitle(row)}”.` : <>{action === 'relist' ? 'Relisted' : 'Listed'} “{sentTitle(row)}” on eBay{r.itemId ? ` as #${r.itemId}` : ''}.<ShopifyTitleNote r={row} /></>);
      await list.reload();
    } catch (e) { if (e.unauthorized) onSignOut(); else setAerr(e.message || 'That did not go through.'); throw e; }
    finally { setBusy(''); }
  }
  const quietAct = (row, action) => act(row, action).catch(() => {});

  const cols = [
    { h: 'Photo', thumb: true, cell: (r) => <Thumb src={r.image} alt={r.title} /> },
    { h: 'Shoe', primary: true, cell: (r) => (
      <div>
        <div className="ebl-title">{r.title}</div>
        <div className="muted xs ebl-meta">
          {r.style && <span>{r.style}</span>}
          {r.view_url ? <a className="ebl-link" href={r.view_url} target="_blank" rel="noreferrer">on eBay{r.item_id ? ` #${r.item_id}` : ''} ↗</a> : (r.item_id && <span>#{r.item_id}</span>)}
        </div>
        {r.has_ebay_edit && (
          <div className="esy-ebayedit xs" data-ebay-edit>
            <b>eBay only:</b> {r.ebay_title ? <>“{r.ebay_title}”</> : 'Shopify title'}
            {r.ebay_pictures ? ` · ${r.ebay_pictures} photo${r.ebay_pictures === 1 ? '' : 's'}` : ''}{r.ebay_description ? ' · own description' : ''}
          </div>
        )}
      </div>) },
    ...(narrow ? [] : [{ h: 'Style', cell: (r) => r.style || <span className="muted">—</span> }]),
    { h: 'Sizes', cell: (r) => (sizesText(r.sizes) ? <span>{sizesText(r.sizes)}{r.qty != null && <span className="muted"> · qty {fmt(r.qty)}</span>}</span> : (r.qty != null ? `qty ${fmt(r.qty)}` : '')) },
    ...(sub === 'needs_attention' ? [{ h: 'What is wrong and how to fix it', cell: (r) => (
      <ul className="esy-issues">{(r.issues || []).map((i, n) => (
        <li key={`${i.code}-${n}`}><b>{i.message}</b>{i.fix && <div className="esy-fix"><span className="muted">Fix: </span>{i.fix}</div>}</li>
      ))}{(!r.issues || !r.issues.length) && <li className="muted">eBay did not say why. Press Check with eBay.</li>}</ul>) }] : []),
    { h: 'Checked', cell: (r) => (r.checked_at ? when(r.checked_at) : (sub === 'needs_attention' ? 'never' : '')) },
    ...(canEdit ? [{ h: 'Actions', cell: (r) => (
      <div className="esy-actions">
        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => quietAct(r, 'verify')}>{busy === `verify:${r.shopify_product_id}` ? 'Asking…' : 'Check with eBay'}</button>
        {sub !== 'uploaded' && <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setEditing(r)}>Edit for eBay</button>}
        {sub === 'needs_attention' && (r.issues || []).some((i) => i.code === 'duplicate_sku') && (
          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setDupOf(r)}>End the extra listing</button>
        )}
        {sub !== 'uploaded' && (!r.item_id || r.ended_by_stock) && (
          <button type="button" className="btn primary sm" disabled={!!busy} onClick={() => { setAerr(''); setListing(r); }}>
            {busy === `${r.item_id ? 'relist' : 'list'}:${r.shopify_product_id}` ? (r.item_id ? 'Relisting…' : 'Listing…') : (r.item_id ? 'Relist on eBay' : 'List on eBay')}
          </button>
        )}
      </div>) }] : []),
  ];

  return (
    <div className="card">
      <div className="esy-filters">
        <SubTabs items={[['uploaded', 'Uploaded'], ['not_uploaded', 'Not Uploaded'], ['needs_attention', 'Needs Attention']]} value={sub} onChange={setSub} counts={tabs} />
        <SearchBox value={q} onChange={setQ} placeholder="Search title, style or SKU" />
      </div>
      {msg && <div className="notice mt">{msg}</div>}
      {aerr && <div className="error mt" role="alert" data-testid="esy-action-error">{aerr}</div>}
      {sub === 'needs_attention' && <p className="muted sm">Shoes eBay refused or that we can't list yet, with the fix in plain words. Edit for eBay changes the eBay listing only; Shopify stays as it is.</p>}
      {/* A search that finds nothing must not read as "nothing needs attention" (page-guide QA, 2026-12-28). */}
      <Body st={list} empty={q.trim() ? 'No shoe on this list matches the search.' : sub === 'needs_attention' ? 'Nothing needs attention.' : sub === 'uploaded' ? 'No shoes on eBay match.' : 'No shoes are waiting to be uploaded.'}>
        <DataList rows={list.rows} cols={cols} rowKey={(r) => r.shopify_product_id} narrow={narrow} label="Shopify products" />
      </Body>
      <Pager p={list.pager} label="shoes" />
      <SyncGuide canEdit={canEdit} top={top} closeSignal={(editing ? 1 : 0) + (dupOf ? 2 : 0) + (listing ? 4 : 0)}
        s={{ tab: 'products', sub, actionError: !!aerr, ...listGuide(list, q) }} />
      {editing && <EbayEditModal row={editing} onClose={() => setEditing(null)} onDone={() => { list.reload(); }} onSignOut={onSignOut} />}
      {dupOf && <DuplicateModal row={dupOf} onClose={() => setDupOf(null)} onDone={() => { list.reload(); }} onSignOut={onSignOut} />}
      {listing && (
        <FormModal title={listing.item_id ? 'Relist on eBay now?' : 'List on eBay now?'} submitLabel={listing.item_id ? 'Yes, relist it' : 'Yes, list it'}
          message={<>This puts “{sentTitle(listing)}” on eBay as a real listing now{createMode === 'live' ? '' : ', even though New listings is in Test mode'}. It is checked against eBay first, and is not listed if a size or the style code is already on eBay. The kill switch still stops it.<ShopifyTitleNote r={listing} /></>}
          onClose={() => setListing(null)}
          onSubmit={async () => { const r = listing; setListing(null); await quietAct(r, r.item_id ? 'relist' : 'list'); }} />
      )}
    </div>
  );
}

// ---------- eBay Products ----------
const RULE_WORDS = { kept_lock: 'Kept: locked', kept_repriced: 'Kept: repriced', kept_manual: 'Kept: set on eBay', follows_shopify: 'Follows Shopify' };
const ruleWords = (r) => RULE_WORDS[r] || '';
function ListingsTab({ narrow, onSignOut, onTab, canEdit, top }) {
  const [f, setF] = useQueryParam('sf', 'all');
  const [q, setQ] = useQueryParam('syncq', '');
  const fetcher = useCallback((offset) => api.ebaySyncListings({ filter: f, q, offset }), [f, q]);
  const ebayPage = window.location.pathname.startsWith('/ph') ? '/ph/ebay-listings' : '/ebay';
  const jump = (t) => (e) => { e.preventDefault(); onTab(t); };
  const list = usePaged(fetcher, [f, q], onSignOut);
  const [tabs, setTabs] = useState(null);
  useEffect(() => { if (list.data?.tabs) setTabs(list.data.tabs); }, [list.data]);
  const cols = [
    { h: 'Listing', primary: true, cell: (r) => (
      <div><div className="ebl-title">{r.title}</div>
        <div className="muted xs ebl-meta">{r.view_url ? <a className="ebl-link" href={r.view_url} target="_blank" rel="noreferrer">#{r.item_id} ↗</a> : <span>#{r.item_id}</span>}</div></div>) },
    { h: 'SKU', cell: (r) => <span className="ebl-sku">{r.sku || '—'}</span> },
    { h: 'Size', cell: (r) => r.size || '' },
    { h: 'Qty eBay / Shopify', cell: (r) => <span className={r.ebay_qty !== r.shopify_qty ? 'warn-text' : ''}>{r.ebay_qty ?? '—'} / {r.shopify_qty ?? '—'}{r.over && <span className="esy-over-tag" data-over>eBay has more</span>}</span> },
    { h: 'Price eBay / Shopify', cell: (r) => <span className={Number(r.ebay_price) !== Number(r.shopify_price) ? 'warn-text' : ''}>{money(r.ebay_price)} / {money(r.shopify_price)}</span> },
    { h: 'Price rule', cell: (r) => ruleWords(r.price_rule) },
    { h: 'State', cell: (r) => (r.state ? <span>{r.state === 'duplicate' ? 'Duplicate: SKU on more than one listing' : r.state === 'no_shopify' && !r.sku ? 'No Custom label' : human(r.state)}{r.drift_since ? <span className="muted xs"> · since {when(r.drift_since)}</span> : ''}</span> : '') },
  ];
  return (
    <div className="card">
      <div className="esy-filters">
        <SubTabs items={[['all', 'All'], ['over', 'More than Shopify'], ['qty_drift', 'Stock differs'], ['price_kept', 'Price kept'], ['price_drift', 'Price differs'], ['no_shopify', 'Not in Shopify']]} value={f} onChange={setF} counts={tabs} />
        <SearchBox value={q} onChange={setQ} placeholder="Search title, SKU or item #" />
      </div>
      {f === 'over' && <p className="sm" data-link-note="over">These sizes offer more pairs on eBay than Shopify holds, so a pair could be sold twice. A SKU on two listings is counted across both; a SKU that is not in Shopify, or a size with no Custom label, counts as 0 in Shopify.</p>}
      {f === 'no_shopify' && <p className="sm" data-link-note="end">Ending these is done in the <a className="ebl-link" href={`${ebayPage}?tab=orphans`} onClick={jump('orphans')}>Not in Shopify — end</a> tab.</p>}
      {f === 'price_kept' && <p className="sm" data-link-note="reprice">Repricing is done in the <a className="ebl-link" href={`${ebayPage}?tab=reprice`} onClick={jump('reprice')}>Reprice</a> tab.</p>}
      <p className="muted sm">Each row is one size. “Kept” means a lock, a reprice or a price set on eBay holds it; “Follows Shopify” means the Shopify price goes to eBay once Price is live.</p>
      <Body st={list} empty="No eBay sizes match.">
        <DataList rows={list.rows} cols={cols} rowKey={(r) => `${r.item_id}|${r.sku}|${r.size}`} narrow={narrow} label="eBay sizes" />
      </Body>
      <Pager p={list.pager} label="sizes" />
      <SyncGuide canEdit={canEdit} top={top} s={{ tab: 'listings', filter: f, ...listGuide(list, q) }} />
    </div>
  );
}

// ---------- Linked Inventory ----------
function InventoryTab({ narrow, onSignOut, canEdit, top }) {
  const [q, setQ] = useQueryParam('syncq', '');
  const fetcher = useCallback((offset) => api.ebaySyncInventory({ q, offset }), [q]);
  const list = usePaged(fetcher, [q], onSignOut);
  const cols = [
    { h: 'SKU', primary: true, cell: (r) => <div><b className="ebl-sku">{r.sku}</b>{r.title && <div className="muted xs">{r.title}</div>}</div> },
    { h: 'Shopify stock', cell: (r) => { return fmt(r.stock); } },
    { h: 'eBay listings sharing it', cell: (r) => fmt(r.listing_count) },
    { h: 'Check', cell: (r) => (r.duplicate ? <span className="warn-text">Duplicate: this SKU is on more than one listing or variant. We show it and never guess.</span> : <span className="muted">fine</span>) },
  ];
  return (
    <div className="card">
      <div className="esy-filters"><SearchBox value={q} onChange={setQ} placeholder="Search SKU" /></div>
      <p className="muted sm">Shopify and eBay are linked by exact SKU only, the same way DPL does it.</p>
      <Body st={list} empty="No SKUs match.">
        <DataList rows={list.rows} cols={cols} rowKey={(r) => r.sku} narrow={narrow} label="Linked inventory" />
      </Body>
      <Pager p={list.pager} label="SKUs" />
      <SyncGuide canEdit={canEdit} top={top} s={{ tab: 'inventory', ...listGuide(list, q) }} />
    </div>
  );
}

// ---------- Profiles ----------
function ProfileCard({ profile, canEdit, onSaved, onSignOut, justSaved, onEdit }) {
  const [name, setName] = useState(profile.name || '');
  const [vals, setVals] = useState(() => Object.fromEntries(Object.entries(profile.config || {}).map(([k, v]) => [k, typeof v === 'object' && v !== null ? JSON.stringify(v, null, 1) : String(v ?? '')])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  async function save() {
    setErr(''); setOk(false); onEdit?.();
    const config = {};
    for (const [k, orig] of Object.entries(profile.config || {})) {
      const raw = vals[k];
      if (typeof orig === 'object' && orig !== null) {
        try { config[k] = JSON.parse(raw); } catch { return setErr(`“${human(k)}” is not valid. Check the brackets and quotes.`); }
      } else if (typeof orig === 'number') {
        if (raw.trim() === '' || Number.isNaN(Number(raw))) return setErr(`“${human(k)}” must be a number.`);
        config[k] = Number(raw);
      } else config[k] = raw;
    }
    setBusy(true);
    try { await api.ebaySyncProfileSave({ id: profile.id, name, is_default: profile.is_default, config }); setOk(true); onSaved(); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message || 'That did not save.'); }
    finally { setBusy(false); }
  }
  return (
    <div className="card" data-profile={profile.id}>
      <div className="esy-head">
        <h3 className="er-step-title">{profile.name || 'Profile'}{profile.is_default ? ' (default)' : ''}</h3>
      </div>
      <div className="esy-prof">
        {canEdit && (
          <label className="esy-field"><span>Name</span><input className="input" value={name} onChange={(e) => { setName(e.target.value); setOk(false); onEdit?.(); }} /></label>
        )}
        {Object.entries(profile.config || {}).map(([k, orig]) => (
          <label className="esy-field" key={k}><span>{human(k)}</span>
            {typeof orig === 'object' && orig !== null
              ? <textarea className="input" rows={Math.min(8, String(vals[k]).split('\n').length + 1)} value={vals[k]} disabled={!canEdit} onChange={(e) => { setVals((s) => ({ ...s, [k]: e.target.value })); setOk(false); onEdit?.(); }} />
              : <input className="input" value={vals[k]} disabled={!canEdit} inputMode={typeof orig === 'number' ? 'decimal' : undefined} onChange={(e) => { setVals((s) => ({ ...s, [k]: e.target.value })); setOk(false); onEdit?.(); }} />}
          </label>
        ))}
      </div>
      {err && <div className="error mt" role="alert">{err}</div>}
      {(ok || justSaved) && !err && <div className="notice mt" data-testid="esy-prof-saved">Saved.</div>}
      {canEdit
        ? <button type="button" className="btn primary mt" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save profile'}</button>
        : <p className="muted sm">Only an admin, or someone with Connect integrations, can change a profile.</p>}
    </div>
  );
}
function ProfilesTab({ canEdit, onSignOut, top }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  // The card is re-made when its saved values change (its key), which used to wipe "Saved." the
  // moment it appeared. The tab remembers which profile was just saved (page-guide QA, 2026-12-28).
  const [savedId, setSavedId] = useState(null);
  const load = useCallback(async () => {
    try { setData(await api.ebaySyncProfiles()); setErr(''); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message || 'Could not load.'); }
  }, [onSignOut]);
  useEffect(() => { load(); }, [load]);
  useLive(['ebay_sync_profiles'], load, { mount: false });
  const profiles = data?.profiles || [];
  const guide = <SyncGuide canEdit={canEdit} top={top} s={{ tab: 'profiles', profError: !!err && !data, profLoading: !data && !err, profiles: profiles.length }} />;
  if (err && !data) return <><div className="error mt" role="alert" data-testid="esy-prof-failed">Could not load profiles: {err} <button type="button" className="btn ghost sm" onClick={load}>Try again</button></div>{guide}</>;
  if (!data) return <><p className="muted mt" data-testid="esy-prof-loading">Loading…</p>{guide}</>;
  if (!profiles.length) return <><p className="muted mt" data-testid="esy-prof-none">No profile yet.</p>{guide}</>;
  return <>{profiles.map((p) => <ProfileCard key={`${p.id}-${JSON.stringify(p.config)}`} profile={p} canEdit={canEdit} onSignOut={onSignOut}
    justSaved={savedId === p.id} onEdit={() => setSavedId(null)} onSaved={() => { setSavedId(p.id); load(); }} />)}{guide}</>;
}

// ---------- Settings + Log ----------
function SettingsTab({ st, canEdit, narrow, onChanged, onSignOut, top }) {
  const s = st.settings || {};
  const sw = s.switches || {};
  const [confirm, setConfirm] = useState(null);   // { kind: 'live', part } | { kind: 'killoff' }
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [blast, setBlast] = useState(String(s.blastPct ?? ''));
  useEffect(() => { setBlast(String(s.blastPct ?? '')); }, [s.blastPct]);

  async function save(body) {
    setErr(''); setBusy(true);
    try { const r = await api.ebaySyncSettings(body); onChanged(r.settings); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message || 'That did not go through.'); throw e; }
    finally { setBusy(false); }
  }
  const quiet = (body) => save(body).catch(() => {});
  const pick = (part, mode) => {
    if ((sw[part.key] || 'off') === mode) return;
    if (mode === 'live') setConfirm({ kind: 'live', part });
    else quiet({ switches: { [part.key]: mode } });
  };

  return (
    <>
      {err && <div className="error mt" role="alert" data-testid="esy-settings-error">{err}</div>}
      {!canEdit && <div className="notice mt" data-testid="esy-readonly">You can look at the switches but not change them. Only an admin, or someone with Connect integrations, can.</div>}

      <div className={`card esy-kill${s.kill ? ' on' : ''}`}>
        <h3 className="er-step-title">Kill switch</h3>
        {s.kill ? (
          <>
            <p className="error" role="status">The kill switch is ON. The sync starts no new write to eBay. A write already sent to eBay may still finish. The Reprice, Coupons and “Not in Shopify — end” tabs are not stopped by it.</p>
            {canEdit && <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirm({ kind: 'killoff' })}>Turn the kill switch off</button>}
          </>
        ) : (
          <>
            {/* The switch stops the SYNC only: api/ebay/reprice.js, coupons.js and end.js never read it (page-guide QA, 2026-12-28). */}
            <p className="muted sm">Stops every new eBay write of the sync. A write already sent to eBay may still finish. It does not touch DPL, and it does not stop the Reprice, Coupons or “Not in Shopify — end” tabs.</p>
            {canEdit && <button type="button" className="btn danger esy-killbtn" disabled={busy} onClick={() => quiet({ kill: true })}>STOP EVERYTHING NOW</button>}
          </>
        )}
      </div>

      <div className="card" data-guide="esy-switches">
        <h3 className="er-step-title">What we write</h3>
        <p className="muted sm">Off does nothing. Test records what we would do and writes nothing. Live writes for real, and DPL writes the same thing too while it is still on.</p>
        {PARTS.map((p) => {
          const m = sw[p.key] || 'off';
          return (
            <div className="esy-switch" key={p.key} data-switch={p.key}>
              <div className="esy-switch-name"><b>{p.label}</b><div className="muted xs">{modeWords(m)}</div>
                {/* Test doesn't mean nothing is live: the listings our sync created get live stock
                    (ebaySyncCreatedItemIds). Said here too, where someone would flip Stock. */}
                {p.key === 'stock' && m === 'shadow' && !s.kill && st.counts?.created_stock_live > 0 && (
                  <div className="muted xs esy-created-live" data-created-live-setting>But Live for the {st.counts.created_stock_live} listings we created</div>
                )}
              </div>
              <div className="seg sm esy-seg" role="group" aria-label={`${p.label} mode`}>
                {MODE_BUTTONS.map(([k, label]) => (
                  <button key={k} type="button" className={`seg-btn${m === k ? ' on' : ''}${k === 'live' && m === k ? ' no' : ''}`} aria-pressed={m === k}
                    disabled={!canEdit || busy} onClick={() => pick(p, k)}>{label}</button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card" data-guide="esy-limits">
        <h3 className="er-step-title">Safety limits</h3>
        <div className="esy-limits">
          <label className="esy-field"><span>Blast limit (% of listings one run may change)</span>
            <input className="input" inputMode="decimal" value={blast} disabled={!canEdit} onChange={(e) => setBlast(e.target.value)} /></label>
        </div>
        {canEdit && <button type="button" className="btn primary mt" disabled={busy || blast.trim() === '' || Number.isNaN(Number(blast))}
          onClick={() => quiet({ blastPct: Number(blast) })}>Save limits</button>}
      </div>

      <LogCard narrow={narrow} onSignOut={onSignOut} />
      <SyncGuide canEdit={canEdit} top={top} closeSignal={confirm ? 1 : 0} s={{ tab: 'settings', settingsError: !!err }} />

      {confirm?.kind === 'live' && (
        <FormModal danger title={`Turn ${confirm.part.label} live?`} submitLabel="Yes, go live"
          message={`${LIVE_EFFECT[confirm.part.key]} DPL also writes this while it is still on, so for now two systems write the same thing. Every write is logged. The kill switch stops it at once.`}
          onClose={() => setConfirm(null)}
          onSubmit={async () => { await save({ switches: { [confirm.part.key]: 'live' } }); setConfirm(null); }} />
      )}
      {confirm?.kind === 'killoff' && (
        <FormModal title="Turn the kill switch off?" submitLabel="Yes, allow writes again"
          message="Parts that are set to Live will start writing again straight away."
          onClose={() => setConfirm(null)}
          onSubmit={async () => { await save({ kill: false }); setConfirm(null); }} />
      )}
    </>
  );
}

function LogCard({ narrow, onSignOut }) {
  const [domain, setDomain] = useState('');
  const [mode, setMode] = useState('');
  const fetcher = useCallback((offset) => api.ebaySyncLog({ domain, mode, offset }), [domain, mode]);
  const list = usePaged(fetcher, [domain, mode], onSignOut);
  const short = (v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const cols = [
    { h: 'When', primary: true, cell: (r) => <b>{when(r.at)}</b> },
    { h: 'Part', cell: (r) => human(r.domain) },
    { h: 'What', cell: (r) => human(r.action) },
    { h: 'Mode', cell: (r) => (r.mode === 'shadow' ? 'Test' : human(r.mode)) },
    { h: 'SKU / item', cell: (r) => [r.sku, r.item_id].filter(Boolean).join(' · ') },
    { h: 'Before → after', cell: (r) => (r.before == null && r.after == null ? '' : <span className="esy-ba">{short(r.before)} → {short(r.after)}</span>) },
    { h: 'Result', cell: (r) => (r.ok === false ? <span className="error">Failed{r.error ? `: ${r.error}` : ''}</span> : <span className="ebl-ok">ok</span>) },
    { h: 'By', cell: (r) => r.by || '' },
  ];
  return (
    <div className="card" data-guide="esy-log">
      <h3 className="er-step-title">Log of every write</h3>
      <div className="esy-filters">
        <select className="input esy-select" value={domain} onChange={(e) => setDomain(e.target.value)} aria-label="Filter log by part">
          <option value="">All parts</option>
          {PARTS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        <select className="input esy-select" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Filter log by mode">
          <option value="">Test and Live</option><option value="shadow">Test only</option><option value="live">Live only</option>
        </select>
      </div>
      <Body st={list} empty={domain || mode ? 'Nothing is logged for this part and mode.' : 'Nothing logged yet.'}>
        <DataList rows={list.rows} cols={cols} rowKey={(r) => r.id} narrow={narrow} label="Sync log" />
      </Body>
      <Pager p={list.pager} label="entries" />
    </div>
  );
}

// ---------- Page ----------
const TABS = [['overview', 'Overview'], ['products', 'Shopify Products'], ['listings', 'eBay Products'], ['inventory', 'Linked Inventory'], ['profiles', 'Profiles'], ['settings', 'Settings + Log']];

export function EbaySync({ user, onTab, onSignOut }) {
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const canEdit = isAdmin || hasPriv(user, 'connect_integrations');
  const narrow = useNarrow();
  const [tab, setTabRaw] = useQueryParam('sync', 'overview');
  // The search box is per section: leaving a section drops its ?syncq so it can't filter the next one.
  const setTab = (k) => { if (k !== tab) writeParam('syncq', ''); setTabRaw(k); };
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try { setSt(await api.ebaySyncStatus()); setErr(''); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message || 'Could not load.'); }
  }, [onSignOut]);
  useEffect(() => { load(); }, [load]);
  useLive(LIVE_TABLES, load, { mount: false });

  async function run(pass, extra) {
    setBusy(pass); setNotice(''); setErr('');
    // The server answers started:false when that check is already running: say that, not "Started" (page-guide QA, 2026-12-28).
    try { const r = await api.ebaySyncRun(pass, extra); setNotice(r?.started === false ? 'That check is already running, so it was not started again. The result shows under Last runs when it ends.' : 'Started. The result shows under Last runs.'); await load(); }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message || 'That did not start.'); }
    finally { setBusy(''); }
  }
  const onChanged = (settings) => { if (settings) setSt((s) => ({ ...s, settings })); load(); };
  const top = { error: !!err && !!st, kill: !!st?.settings?.kill };

  return (
    <div className="esy">
      {err && !st && <div className="error mt" role="alert" data-testid="esy-load-failed">Could not load eBay Sync: {err} <button type="button" className="btn ghost sm" onClick={load}>Try again</button></div>}
      {err && st && <div className="error mt" role="alert" data-testid="esy-error">{err}</div>}
      {notice && <div className="notice mt" data-testid="esy-notice">{notice}</div>}
      {st?.settings?.kill && <div className="error esy-killbanner" role="status">Kill switch is ON. The sync starts no new write to eBay. A write already sent may still finish.</div>}

      <div className="esy-tabs seg" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`seg-btn${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {!st && !err && <p className="muted mt" data-testid="esy-loading">Loading…</p>}
      {st && tab === 'overview' && <Overview st={st} canEdit={canEdit} onRun={run} busy={busy} onSeeOver={() => { writeParam('sf', 'over'); setTab('listings'); }} />}
      {st && tab === 'products' && <ProductsTab st={st} canEdit={canEdit} narrow={narrow} onSignOut={onSignOut} top={top} />}
      {st && tab === 'listings' && <ListingsTab narrow={narrow} onSignOut={onSignOut} onTab={onTab} canEdit={canEdit} top={top} />}
      {st && tab === 'inventory' && <InventoryTab narrow={narrow} onSignOut={onSignOut} canEdit={canEdit} top={top} />}
      {st && tab === 'profiles' && <ProfilesTab canEdit={canEdit} onSignOut={onSignOut} top={top} />}
      {st && tab === 'settings' && <SettingsTab st={st} canEdit={canEdit} narrow={narrow} onChanged={onChanged} onSignOut={onSignOut} top={top} />}
      {/* Every other section mounts its own "?" (it knows its own list); an unknown ?sync= shows no section and gets this one too. */}
      {(!st || !['products', 'listings', 'inventory', 'profiles', 'settings'].includes(tab)) && (
        <PageGuide name="eBay · Sync" help={canEdit ? EBAY_SYNC_HELP : EBAY_SYNC_VIEW_HELP} fallback="overview" tour={(k) => ebaySyncTour(k, canEdit)}
          helpKey={ebaySyncHelpKey({ loaded: !!st, loadError: !!err && !st, topError: top.error, kill: top.kill, tab: 'overview',
            aborted: !!st?.passes?.reconcile?.aborted, needPerson: (st?.oversell?.dup_need_person || []).length > 0, over: (st?.oversell?.sizes || 0) > 0,
            passFailed: Object.values(st?.passes || {}).some((p) => p?.at && p.ok === false) })} />
      )}
    </div>
  );
}
