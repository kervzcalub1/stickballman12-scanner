// II Export → "Enter in II by hand" (docs/context/ii-export.md).
//
// A ROW is the pairs that were on it when it was taken. Pairs of the same shoe that arrive later
// are a NEW row, and done rows stay separate rows: nothing is merged (owner, 2026-12-29).
//
// II's bulk upload does not fill its meta fields, so after the recount the team types every shoe
// into Intelligent Inventory. This is the worklist for that: take a shoe (one style code with all
// of its sizes) and it is locked to you, today's price for every size is pulled at that moment,
// and when it is in II you mark it done. Nobody can take a shoe somebody else is working on.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive } from '../hooks.js';
import { estDate, estTime } from '../lib/format.js';
import {
  II_WEIGHT, II_WEIGHT_UNIT, II_TAGS, II_DESCRIPTION, DEFAULT_MARKUP, PRICE_BASIS_LABEL, COST_SOURCE_LABEL,
  iiEntryRows, iiHistoryLine, iiFileName, iiUnitPrice,
} from '../lib/iiExport.js';

const money = (n) => (n == null ? '' : `$${Number(n).toFixed(2)}`);
const PER_PAGE = 50;
const VIEWS = [['todo', 'To do'], ['working', 'Being worked on'], ['done', 'Done']];
// This browser's own id: with the account it makes the HOLDER of a row, so two people signed in
// on the shared admin login are two holders (a refresh or a second tab is the same one).
// With storage blocked the id lives for this page only: still its own holder, never the bare account.
const newDevice = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-dev`);
let pageDevice = '';
const deviceId = () => {
  try {
    let d = localStorage.getItem('iie_device');
    if (!d) { d = newDevice(); localStorage.setItem('iie_device', d); }
    return d;
  } catch { pageDevice = pageDevice || newDevice(); return pageDevice; }
};
const send = (action, code, extra = {}) => api.iiEntryAct(action, code, { ...extra, device: deviceId() });
const pairsWord = (n) => `${n} pair${n === 1 ? '' : 's'}`;

function Copy({ text, label }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn xs ghost" aria-label={`Copy ${label}`}
      onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* the text is on screen to select */ } }}>
      {ok ? 'Copied' : 'Copy'}
    </button>
  );
}

// Who took the rows of this shoe, who marked them, who gave them back (like New Inventory's History).
function EntryHistory({ row, onClose }) {
  const [state, setState] = useState({ loading: true, events: [], error: '' });
  useEffect(() => {
    let off = false;
    api.iiEntryHistory(row.code)
      .then((d) => { if (!off) setState({ loading: false, events: d.events || [], error: '' }); })
      .catch((e) => { if (!off) setState({ loading: false, events: [], error: e.message || 'The history did not load.' }); });
    return () => { off = true; };
  }, [row.code]);
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal hist-modal" role="dialog" aria-modal="true" aria-label="History" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">History: {row.name || row.styleId} {row.styleId ? `(${row.styleId})` : ''}</h3>
        {state.loading ? <p className="muted">Loading…</p>
          : state.error ? <div className="error">{state.error}</div>
            : !state.events.length ? <p className="muted">Nobody has taken this shoe yet.</p>
              : (
                <div className="timeline hist-timeline">
                  {state.events.map((e) => (
                    <div className="tl-item" key={e.id}>
                      <div className="tl-dot" />
                      <div className="tl-body">
                        <div className={(row.entryId ?? row.claim?.id) != null && String(e.entry_id) === String(row.entryId ?? row.claim?.id) ? 'iie-hl' : ''}>{iiHistoryLine(e)}</div>
                        <div className="muted xs">{estDate(e.created_at)} {estTime(e.created_at)} EST{e.entry_id ? ` · row #${e.entry_id}` : ''}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>, document.body);
}

export function IiEntry({ onHome, onSignOut, tabs = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [view, setView] = useQueryParam('show', 'todo');
  const [q, setQ] = useQueryParam('q', '');
  const [pageRaw, setPageRaw] = useQueryParam('page', '1');
  const [off, setOff] = useState(() => new Set());        // sizes of my shoe that I did NOT enter (line keys)
  const [undoAsk, setUndoAsk] = useState('');
  const [historyFor, setHistoryFor] = useState(null);
  const lastAt = useRef(null);
  const pricingFor = useRef('');
  const stamp = useRef(0);          // goes up with every action of mine: a list read that started before it is dropped

  const act = async (action, code, extra) => { try { return await send(action, code, extra); } finally { if (action !== 'beat') stamp.current += 1; } };
  const fail = (e) => { if (e.unauthorized) return onSignOut(); setError(e.message || 'That did not go through.'); };
  async function load() {
    setError('');
    const mark = stamp.current;
    try {
      const d = await api.iiEntry(deviceId());
      if (mark !== stamp.current) return;       // I took, marked or released something meanwhile: this reading is older than that
      lastAt.current = d.at; setData(d);
    } catch (e) { fail(e); }
  }
  // What other people did since the last read: who holds which shoe, and which pairs were marked.
  async function light() {
    if (!lastAt.current) return;
    try {
      const d = await api.iiEntryLight(lastAt.current);
      lastAt.current = d.at;
      setData((cur) => {
        if (!cur) return cur;
        const marks = new Map((d.marks || []).map((m) => [String(m.id), m]));
        const rows = marks.size ? cur.rows.map((r) => (marks.has(String(r.id)) ? { ...r, ...marks.get(String(r.id)) } : r)) : cur.rows;
        return { ...cur, rows, claims: d.claims };
      });
    } catch (e) { if (e.unauthorized) onSignOut(); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['ii_entry_claims'], light, { mount: false, paused: !!busy });
  // Like New Inventory: a pair received, counted, sold or re-sized anywhere shows here without a
  // refresh. It is the whole list in one read, so at most one re-read every 20 seconds.
  useLive(['items', 'batches'], load, { mount: false, minGap: 20_000, paused: !!busy });

  const markup = data?.markup ?? DEFAULT_MARKUP;
  const me = data?.me;
  const claims = data?.claims || [];
  const mine = claims.find((c) => c.holder === me?.holder) || null;
  const all = useMemo(() => (data ? iiEntryRows(data.rows, { claims, markup }) : []), [data, claims, markup]);
  const myShoe = mine ? all.find((r) => r.state === 'working' && r.claim?.id === mine.id) || null : null;
  // Pairs of the shoe in hand that are NOT on my row: they came in after I took it, and sit on
  // their own To do row. Said on the card, so the person knows there is more of this shoe.
  const later = mine ? all.find((r) => r.state === 'todo' && r.code === mine.code) || null : null;

  // Put the fresh rows of one shoe (as the server just read them) in place of the ones on screen.
  const swapRows = (cur, code, rows) => {
    const ids = new Set((rows || []).map((r) => String(r.id)));
    const keep = cur.rows.filter((r) => !ids.has(String(r.id)));
    return [...keep, ...(rows || [])];
  };
  const setClaim = (cur, claim, code) => [...cur.claims.filter((c) => c.code !== code && c.holder !== (claim?.holder ?? '')), ...(claim ? [claim] : [])];

  async function pullPrices(code) {
    if (pricingFor.current === code) return;
    pricingFor.current = code; setBusy('price'); setError('');
    try {
      const r = await act('price', code);
      if (r.configured === false) setError('Alias pricing is not set up on this server, so today’s prices cannot be pulled. The saved prices are shown instead.');
      setData((cur) => cur && ({ ...cur, rows: swapRows(cur, code, r.rows), claims: setClaim(cur, r.claim, code) }));
    } catch (e) {
      if (e.data?.lost) { setNote(''); await load(); }
      fail(e);
    } finally { pricingFor.current = ''; setBusy(''); }
  }
  async function take(shoe) {
    if (busy) return;
    setBusy(`take:${shoe.key}`); setError(''); setNote(''); setOff(new Set());
    try {
      const r = await act('take', shoe.code);
      setData((cur) => cur && ({ ...cur, rows: swapRows(cur, shoe.code, r.rows), claims: setClaim(cur, r.claim, shoe.code) }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setBusy('');
      await pullPrices(shoe.code);
    } catch (e) { setBusy(''); await light(); fail(e); }
  }
  async function release(code, whose, claimId) {
    if (busy) return;
    setBusy('release'); setError('');
    try {
      const r = await act('release', code, whose ? { claim: claimId } : { mine: true });
      if (!r.freed) { setNote(''); setError('That hold was already gone, so nothing was released. The list has been read again.'); await load(); return; }
      setData((cur) => cur && ({ ...cur, claims: cur.claims.filter((c) => c.code !== code) }));
      setNote(whose ? `The row ${whose} was holding is free again. Nothing was marked.` : 'You gave the row back. Nothing was marked, and anyone can take it now.');
    } catch (e) { fail(e); } finally { setBusy(''); }
  }
  async function done() {
    if (busy || !myShoe) return;
    const lines = myShoe.lines.filter((l) => !off.has(l.groupKey));
    const ids = lines.flatMap((l) => l.ids);
    if (!ids.length) { setError('Tick at least one size that you entered in II, or give the row back.'); return; }
    setBusy('done'); setError('');
    try {
      const r = await act('done', myShoe.code, { ids });
      const left = myShoe.pairs - r.marked;
      setData((cur) => cur && ({ ...cur, rows: swapRows(cur, myShoe.code, r.rows), claims: cur.claims.filter((c) => c.code !== myShoe.code) }));
      setNote(`${myShoe.name || myShoe.styleId} is marked as entered in II: ${pairsWord(r.marked)}.`
        + (left > 0 ? ` ${pairsWord(left)} of this shoe ${left === 1 ? 'is' : 'are'} still to do, on a row of the To do list.` : ' Take the next row.'));
      setOff(new Set());
    } catch (e) { if (e.data?.lost) await load(); fail(e); } finally { setBusy(''); }
  }
  async function undo(shoe) {
    if (busy) return;
    if (undoAsk !== shoe.key) { setUndoAsk(shoe.key); return; }
    setBusy('undo'); setError(''); setUndoAsk('');
    try {
      const r = await act('undo', shoe.code, { entry: shoe.entryId });
      setData((cur) => cur && ({ ...cur, rows: swapRows(cur, shoe.code, r.rows) }));
      setNote((r.unmarked > 0 ? `${shoe.name || shoe.styleId} is back on the To do list. ${pairsWord(r.unmarked)} ${r.unmarked === 1 ? 'is' : 'are'} no longer marked as entered in II. The History keeps who did this.` : `Nothing was put back on To do for ${shoe.name || shoe.styleId}.`)
        + (r.kept > 0 ? ` ${pairsWord(r.kept)} of this row ${r.kept === 1 ? 'has' : 'have'} left stock since (sold or held), so ${r.kept === 1 ? 'it stays' : 'they stay'} on the Done row.` : ''));
    } catch (e) { fail(e); } finally { setBusy(''); }
  }

  // While I hold a shoe the page says so every minute; a hold nobody keeps alive is freed.
  useEffect(() => {
    if (!mine) return undefined;
    const t = setInterval(async () => {
      try { const r = await act('beat', mine.code); if (!r.claim) { setError('Your hold on the row ran out, because this page did not report in for 10 minutes. Nothing was marked. Take the row again.'); load(); } }
      catch (e) { if (e.unauthorized) onSignOut(); }
    }, 60_000);
    return () => clearInterval(t);
  }, [mine?.code]); // eslint-disable-line react-hooks/exhaustive-deps
  // A shoe I already hold when the page opens (a refresh) with no prices yet: pull them.
  useEffect(() => { if (mine && !mine.pricedAt && myShoe && !busy) pullPrices(mine.code); }, [mine?.code, mine?.pricedAt, !!myShoe]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c = { todo: [0, 0], working: [0, 0], done: [0, 0] };
    for (const r of all) { c[r.state][0] += 1; c[r.state][1] += r.pairs; }
    return c;
  }, [all]);
  const show = VIEWS.some(([k]) => k === view) ? view : 'todo';
  const listed = useMemo(() => {
    const t = q.trim().toUpperCase();
    return all.filter((r) => r.state === show && (!t || [r.name, r.styleId, r.brand].some((v) => String(v || '').toUpperCase().includes(t))));
  }, [all, show, q]);
  const pages = Math.max(1, Math.ceil(listed.length / PER_PAGE));
  const page = Math.min(Math.max(1, Math.floor(Number(pageRaw)) || 1), pages);
  const rows = listed.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const fresh = (l) => mine?.prices?.[String(l.ourSize).trim()];
  const totalPairs = all.reduce((n, r) => n + r.pairs, 0);
  const enteredPairs = counts.done[1];

  return (
    <div className="app iix-page">
      <TopBar title="II Export" onHome={onHome} onSignOut={onSignOut} />
      {tabs}
      <div className="card">
        <p className="muted sm">
          Every shoe we hold has to be typed into <b>Intelligent Inventory</b> by hand. Take a row and its shoe is locked to you, so nobody else enters the same shoe. Pairs that come in later are always a new row.
          Today’s price for each size is pulled from the market when you take it. When the shoe is in II, mark it done.
        </p>
        {error && <div className="error mt" role="alert">{error}</div>}
        {note && <div className="ok mt" role="status">{note}</div>}
        {data && (
          <p className="iix-counts" role="status">
            <b>{enteredPairs}</b> of <b>{totalPairs}</b> pairs are entered in II.
            {' '}<b>{counts.todo[0]}</b> rows are to do, <b>{counts.working[0]}</b> {counts.working[0] === 1 ? 'is' : 'are'} being worked on and <b>{counts.done[0]}</b> {counts.done[0] === 1 ? 'is' : 'are'} done.
            {' '}<button type="button" className="btn xs ghost" disabled={!!busy} onClick={load}>Read again</button>
          </p>
        )}
      </div>

      {mine && myShoe && (
        <div className="card iie-work" data-testid="iie-work">
          <div className="iie-bar">You are working on this row. It is locked to you until you mark it done or give it back.</div>
          {later && <div className="iix-rule" role="status"><span>{pairsWord(later.pairs)} more of this shoe came in after you took this row ({later.lines.map((l) => `${l.size || l.ourSize} × ${l.quantity}`).join(', ')}). {later.pairs === 1 ? 'It is' : 'They are'} <b>not on this card</b>. {later.pairs === 1 ? 'It waits' : 'They wait'} on a new row of the To do list, which can be taken after you finish this one.</span></div>}
          <div className="iie-head">
            {myShoe.image ? <img className="iie-img" src={myShoe.image} alt="" /> : null}
            <dl className="iie-fields">
              <div><dt>Product Name</dt><dd>{iiFileName(myShoe)} <Copy text={iiFileName(myShoe)} label="the product name" /></dd></div>
              <div><dt>Style ID</dt><dd>{myShoe.styleId || <span className="iix-bad">This pair has no style code on our record.</span>} {myShoe.styleId ? <Copy text={myShoe.styleId} label="the style ID" /> : null}</dd></div>
              <div><dt>Brand</dt><dd>{myShoe.brand || <span className="iix-bad">The name does not say the brand.</span>}</dd></div>
              <div><dt>Category / Condition</dt><dd>Footwear / New</dd></div>
              <div><dt>Weight</dt><dd>{II_WEIGHT} {II_WEIGHT_UNIT}</dd></div>
              <div><dt>Tags</dt><dd>{II_TAGS} <Copy text={II_TAGS} label="the tags" /></dd></div>
              <div><dt>Description</dt><dd>The store’s welcome text. <Copy text={II_DESCRIPTION} label="the description" /></dd></div>
            </dl>
          </div>
          <p className="muted sm mt">
            {busy === 'price' ? 'Pulling today’s prices for every size…'
              : mine.pricedAt ? `Today’s prices were pulled at ${estTime(mine.pricedAt)} EST. The unit price is the market price plus ${markup} %, to the whole dollar.`
                : 'Today’s prices have not been pulled yet.'}
            {' '}<button type="button" className="btn xs ghost" disabled={!!busy} onClick={() => pullPrices(mine.code)}>Pull the prices again</button>
          </p>
          <div className="bc-scroll">
            <table className="table iix-table">
              <thead><tr><th>Entered</th><th>Size</th><th>Quantity</th><th>Market price today</th><th>Unit price for II</th><th>Saved on our record</th><th>Acquisition cost</th><th>Acquired</th></tr></thead>
              <tbody>
                {myShoe.lines.map((l) => {
                  const f = fresh(l); const unit = iiUnitPrice(f?.value, markup);
                  return (
                    <tr key={l.groupKey}>
                      <td><input type="checkbox" checked={!off.has(l.groupKey)} aria-label={`I entered size ${l.size} in II`}
                        onChange={() => setOff((s) => { const n = new Set(s); if (n.has(l.groupKey)) n.delete(l.groupKey); else n.add(l.groupKey); return n; })} /></td>
                      <td><b>{l.size || l.ourSize}</b></td>
                      <td>{l.quantity}</td>
                      <td>{!mine.pricedAt ? <span className="muted">…</span> : f?.value > 0 ? <>{money(f.value)}{PRICE_BASIS_LABEL[f.basis] ? <div className="muted xs">{PRICE_BASIS_LABEL[f.basis]}</div> : null}</>
                        : <span className="iix-bad">{f ? 'The market has no price for this size.' : 'The price could not be pulled. Pull the prices again.'}</span>}</td>
                      <td>{unit > 0 ? <><b className="iie-unit">${unit}</b> <Copy text={String(unit)} label={`the unit price of size ${l.size}`} /></> : <span className="iix-bad">Ask an admin for this price.</span>}</td>
                      <td className="muted">{l.unitPrice > 0 ? `$${l.unitPrice}` : 'none'}</td>
                      <td>{l.costSource === 'none' ? <span className="iix-bad">0</span> : money(l.cost)}
                        {l.costSource === 'some' ? <div className="muted xs">average of {l.costKnown} of {l.quantity} pairs</div> : COST_SOURCE_LABEL[l.costSource] ? <div className="muted xs">{COST_SOURCE_LABEL[l.costSource]}</div> : null}</td>
                      <td>{l.acquiredAt ? estDate(l.acquiredAt) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {myShoe.alreadyIn > 0 && <p className="muted sm mt"><b>{pairsWord(myShoe.alreadyIn)} of this shoe {myShoe.alreadyIn === 1 ? 'is' : 'are'} already in II</b>, from {all.filter((r) => r.state === 'done' && r.code === myShoe.code).map((r) => `the row ${r.enteredBy || 'someone'} entered (${r.lines.map((l) => `${l.size || l.ourSize} × ${l.quantity}`).join(', ')})`).join(' and ')}. Add only the quantities above to that product in II.</p>}
          <p className="muted sm mt">Untick a size that you did not enter. It goes back to the To do list.</p>
          <div className="iix-actions">
            <button type="button" className="btn primary" disabled={!!busy} onClick={done}>{busy === 'done' ? 'Marking…' : '✓ Done. I entered this row in II.'}</button>
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => release(mine.code)}>Give the row back. I did not enter it.</button>
          </div>
        </div>
      )}

      <div className="card">
        <div className="seg iie-views" role="tablist">
          {VIEWS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={show === k} className={`seg-btn${show === k ? ' on' : ''}`} onClick={() => { setView(k); setPageRaw('1'); }}>
              {label} ({counts[k][0]})
            </button>
          ))}
        </div>
        <div className="iix-filters">
          <input className="input iix-search" value={q} onChange={(e) => { setQ(e.target.value); setPageRaw('1'); }} placeholder="Shoe, style code or brand" aria-label="Search" />
        </div>
        {!data ? <p className="muted mt">{error ? 'The list did not load.' : 'Loading every shoe…'}</p> : !rows.length ? (
          <p className="muted mt">{q.trim() ? 'No row on this list matches the search.' : show === 'todo' ? 'No row is left to do.' : show === 'working' ? 'Nobody is working on a row right now.' : 'No row is done yet.'}</p>
        ) : (
          <>
            <div className="iix-pager mt">
              <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPageRaw(String(page - 1))}>← Previous</button>
              <span>Page <b>{page}</b> of {pages}. {listed.length} row{listed.length === 1 ? '' : 's'} ({pairsWord(listed.reduce((n, r) => n + r.pairs, 0))}).</span>
              <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPageRaw(String(page + 1))}>Next →</button>
            </div>
            <div className="bc-scroll">
              <table className="table iix-table iie-list">
                <thead><tr><th>Shoe</th><th>Style ID</th><th>{show === 'done' ? 'Sizes entered' : 'Sizes to enter'}</th><th>Pairs</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const c = r.claim; const isMine = c && c.holder === me?.holder;
                    const cName = c && !isMine && c.username === me?.username ? `${c.name} (on another device)` : c?.name;
                    return (
                      <tr key={r.key} className={isMine ? 'picked' : ''}>
                        <td>{r.name || <span className="iix-bad">no name</span>}<div className="muted xs">{r.brand}</div></td>
                        <td>{r.styleId || <span className="iix-bad">none</span>}</td>
                        <td className="iie-sizes">{r.lines.map((l) => `${l.size || l.ourSize} × ${l.quantity}`).join(', ')}</td>
                        <td>{r.pairs}{r.alreadyIn > 0 ? <div className="muted xs">{r.alreadyIn} of this shoe already in II</div> : null}</td>
                        <td>{r.state === 'working' ? (isMine ? <b>You took this row at {estTime(c.claimedAt)} EST and you are working on it.</b> : <span className="presence-badge">{cName} took this row at {estTime(c.claimedAt)} EST and is working on it.</span>)
                          : r.state === 'done' ? `Entered by ${r.enteredBy || 'someone'} on ${estDate(r.enteredAt)} at ${estTime(r.enteredAt)} EST.`
                            : r.waitFor ? (r.waitFor.holder === me?.holder ? 'These pairs came in after you took your row of this shoe. Finish your row first.' : `${r.waitFor.name} is entering this shoe right now. This row can be taken after they finish.`)
                              : r.alreadyIn > 0 ? 'To do. These pairs came in after the shoe was entered.' : 'To do.'}</td>
                        <td>
                          <button type="button" className="btn sm ghost" onClick={() => setHistoryFor(r)}>🕘 History</button>{' '}
                          {r.state === 'todo' && !r.waitFor && <button type="button" className="btn sm primary" disabled={!!busy || !!mine} title={mine ? 'Finish the row you are working on, or give it back, first.' : ''} onClick={() => take(r)}>{busy === `take:${r.key}` ? 'Taking…' : 'Take this row'}</button>}
                          {r.state === 'working' && !isMine && me?.admin && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => release(r.code, cName, c.id)}>Release it</button>}
                          {r.state === 'done' && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => undo(r)}>{undoAsk === r.key ? 'Tap again to put it back on To do' : 'Not entered after all'}</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {mine && show === 'todo' && <p className="muted sm mt">You can take the next row after you mark your row done or give it back.</p>}
          </>
        )}
      </div>
      {historyFor && <EntryHistory row={historyFor} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}
