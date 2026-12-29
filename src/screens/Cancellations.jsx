// Order Cancellations — the record of orders the floor sent to cancel
// (docs/context/cancellations.md).
//
// Karon used to type every order number at the end of the day. Now the floor sends the bot
// the platform (/alias …) and the photo(s); each order is RECORDED — order number, shoe name,
// SKU, size — and the bot answers once per batch with the list. Since 2026-11-12 there is no
// review step (owner: "no verification anymore — just record it"): this page is the record,
// filtered by platform and by the EST day it was sent.
//
// A row whose photo gave no order number stands out (a person still has to type it off the
// photo) — a marker and a filter, not a status. Anyone who sees the page can fix a row.
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { TopBar, FormModal } from '../components/common.jsx';
import { useLive } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { CANCELLATIONS_HELP, cancellationsHelpKey, cancellationsTour } from '../lib/help/cancellations.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime, estToday } from '../lib/format.js';
import {
  PLATFORMS, platformLabel, cancellationsCsv, CX_PERIODS, periodDays, addDaysYmd, detailsFromLabel, orderKey, numberShown, refParts, ocrLines, FLAGS,
} from '../lib/cancellations.js';

const SOURCE = { telegram: 'photo on Telegram', typed: 'typed to the bot', app: 'added in the app' };
const when = (t) => (t ? `${estDate(t)} ${estTime(t)} EST` : '');
const FIELDS = ['platform', 'order_number', 'product', 'sku', 'size', 'reason', 'note'];
const shortSize = (v) => String(v ?? '').trim().replace(/^US\s*/i, '').replace(/^M\s+/i, '').trim();

// One photo, fetched with the session (order photos are never public) and kept for the visit.
const photoCache = new Map();
function usePhoto(photoId) {
  const [url, setUrl] = useState(() => photoCache.get(photoId) || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!photoId || photoCache.has(photoId)) { setUrl(photoCache.get(photoId) || null); return undefined; }
    let live = true;
    api.cancellationPhoto(photoId)
      .then(({ blob }) => { const u = URL.createObjectURL(blob); photoCache.set(photoId, u); if (live) setUrl(u); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [photoId]);
  return { url, failed };
}

// The whole photo, never cropped (object-fit: contain) — a crop once hid the order number.
function Photo({ photoId, onOpen }) {
  const { url, failed } = usePhoto(photoId);
  if (!photoId) return <div className="cx-photo cx-photo-none"><span>No photo</span><span className="xs">typed in</span></div>;
  if (failed) return <div className="cx-photo cx-photo-none"><span>Photo unavailable</span></div>;
  if (!url) return <div className="cx-photo cx-photo-none">Loading…</div>;
  return (
    <button type="button" className="cx-photo" onClick={() => onOpen(url)} aria-label="Open the photo">
      <img src={url} alt="The photo that was sent" />
    </button>
  );
}

// True only when the text really is on the clipboard (no clipboard on plain http, or the
// browser refused): the green "Copied" line must never be said about nothing.
async function copy(text) {
  try { if (!navigator.clipboard?.writeText) return false; await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// `onState(id, { editing, failed })` tells the page what this row is doing, for the "?" guide.
function Row({ row, me, onChanged, onOpenPhoto, onState, setNote }) {
  const [editing, setEditing] = useState(false);
  // What was refused on THIS row is said ON the row: the top of the page can be far off screen,
  // and a Save that failed must not look like a Save that is still waiting.
  const [err, setErr] = useState('');
  const onError = setErr;
  useEffect(() => { onState(row.id, { editing, failed: !!err }); }, [editing, err]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onState(row.id, null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const missing = !row.order_number;
  const shown = numberShown(row);                  // Stadium Goods: "#34788 | FAR02077816"
  const sgRef = row.platform === 'sg' ? refParts(row.platform_ref).ref : null;
  const canRemove = me?.canRemoveAny || (me?.uid != null && Number(me.uid) === Number(row.sent_by_user_id));
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const open = () => { setErr(''); setDraft(Object.fromEntries(FIELDS.map((k) => [k, row[k] ?? '']))); setEditing(true); };

  async function save() {
    setBusy(true); onError('');
    try {
      await api.saveCancellation({ id: row.id, ...draft });
      setEditing(false); setNote(`#${row.id} saved.`); onChanged();
    } catch (e) { onError(e.message); }
    setBusy(false);
  }

  // The internal tick: "this order was sent to the platform to cancel". Nothing is sent anywhere.
  const plat = platformLabel(row.platform);
  async function markSent(on) {
    setBusy(true); onError('');
    try {
      await api.markCancellationSent(row.id, on);
      setNote(on ? `#${row.id} marked as sent to ${plat || 'the platform'}.` : `#${row.id} is back to not sent.`); onChanged();
    } catch (e) { onError(e.message); }
    setBusy(false);
  }

  return (
    <div className={`cx-row${missing ? ' cx-missing' : ''}${row.submitted_at ? ' cx-sent' : ''}`} data-id={row.id}>
      <Photo photoId={row.photo_id} onOpen={onOpenPhoto} />
      <div className="cx-body">
        <div className="cx-head">
          <span className="cx-plat">{platformLabel(row.platform) || 'No platform'}</span>
          {missing
            ? <span className="inbound-chip sm bad">No order # read — type it from the photo</span>
            : (
              <span className="cx-numwrap">
                {/* Stadium Goods tracks a cancellation by our Shopify order AND the slip's number:
                    both are shown, and copied, as one — "#34788 | FAR02077816". */}
                <code className="cx-num">{shown.startsWith('#') ? '' : '#'}{shown}</code>
                <button type="button" className="btn xs ghost" onClick={async () => {
                  setErr('');
                  if (await copy(shown)) setNote(`Copied ${shown}.`);
                  else { setNote(''); setErr(`${shown} was NOT copied: this browser did not allow it. Nothing is on the clipboard. Select the number and copy it by hand.`); }
                }}>Copy</button>
              </span>
            )}
          {sgRef && <span className="muted xs" title="Stadium Goods' own order number, from Shopify">Stadium Goods order {sgRef}</span>}
          {row.order_match && <span className="inbound-chip sm ok" title="This number is one of our own orders">✓ our {platformLabel(row.platform) || row.order_match} order</span>}
        </div>
        {editing ? (
          <div className="cx-form">
            <label><span>Platform</span>
              <select className="input" value={draft.platform} onChange={set('platform')}>
                <option value="">— pick —</option>
                {PLATFORMS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </label>
            <label className="cx-wide"><span>Order number</span>
              <input className="input cx-num" value={draft.order_number} onChange={set('order_number')} placeholder="as printed on the photo" maxLength={60} />
            </label>
            <label><span>Size</span><input className="input" value={draft.size} onChange={set('size')} maxLength={20} /></label>
            <label className="cx-wide"><span>Shoe name</span><input className="input" value={draft.product} onChange={set('product')} maxLength={200} /></label>
            <label><span>SKU</span><input className="input" value={draft.sku} onChange={set('sku')} maxLength={40} /></label>
            <label><span>Reason</span><input className="input" value={draft.reason} onChange={set('reason')} maxLength={300} /></label>
            <label className="cx-full"><span>Note</span><input className="input" value={draft.note} onChange={set('note')} maxLength={500} /></label>
            <p className="muted xs cx-full">Leave the shoe blank and it is filled from our own order with that number, when we have one.</p>
          </div>
        ) : (
          <div className="cx-shoe">
            <div className="cx-name">{row.product || <span className="muted">No shoe name</span>}</div>
            <div className="cx-sku">
              {row.sku ? <b>{row.sku}</b> : <span className="muted">No SKU</span>}
              {' · '}
              {row.size ? <>size <b>{shortSize(row.size)}</b></> : <span className="muted">no size</span>}
            </div>
            {row.reason && <div className="cx-line"><span className="muted xs">Reason </span>{row.reason}</div>}
            {row.note && <div className="cx-line muted xs">{row.note}</div>}
            {/* Raw vs recorded (src/lib/ocrNormalize.js): what the reader saw on the photo beside
                what was recorded, and why — so an auto-correction can be checked at a glance. */}
            {(row.flags || []).includes('auto_corrected') && (
              <div className="cx-line"><span className="inbound-chip sm warn" title={FLAGS.auto_corrected}>⚠ Auto-corrected — compare with the photo</span></div>
            )}
            {ocrLines(row).map((l) => <div key={l} className="cx-line muted xs" data-testid="cx-ocr">{l}</div>)}
          </div>
        )}
        <div className="muted xs cx-trail">
          #{row.id} · sent by {row.sent_by || '—'} · {when(row.created_at)} · {SOURCE[row.source] || row.source}
          {row.details_from ? <> · shoe from {detailsFromLabel(row.details_from)}</> : null}
        </div>
        {row.submitted_at && (
          <div className="cx-sentline">
            <span className="inbound-chip sm ok">✓ Sent to {plat || 'the platform'} to cancel</span>
            <span className="muted xs">by {row.submitted_by || '—'} · {when(row.submitted_at)}</span>
          </div>
        )}
        {err && <div className="error mt" role="alert" data-testid="cx-row-error">{err}</div>}
        <div className="cx-actions">
          {editing ? <>
            <button type="button" className="btn sm primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setErr(''); setEditing(false); }}>Cancel</button>
          </> : <>
            {row.submitted_at
              ? <button type="button" className="btn sm ghost" disabled={busy} onClick={() => markSent(false)} title="Marked by mistake — put it back to not sent">Undo sent</button>
              : <button type="button" className="btn sm primary" data-guide="cx-mark" disabled={busy || missing} onClick={() => markSent(true)}
                  title={missing ? 'Type the order number first' : 'Our own record only — nothing is sent to the platform'}>✓ Mark sent to {plat || 'platform'}</button>}
            <button type="button" className="btn sm" data-guide="cx-edit" onClick={open}>✎ {missing ? 'Type the order #' : 'Edit'}</button>
            {canRemove && <button type="button" className="btn sm ghost" onClick={() => setRemoving(true)}>Remove</button>}
          </>}
        </div>
      </div>
      {removing && (
        <FormModal title={`Remove #${row.id}?`} message="Only for a photo that isn't an order to cancel. It leaves the list and the end-of-shift messages; the number can be recorded again later." submitLabel="Remove" danger
          fields={[{ name: 'reason', label: 'Why', required: true, placeholder: 'e.g. wrong photo · sent twice · not an order', maxLength: 300 }]}
          onClose={() => setRemoving(false)}
          onSubmit={async (v) => { await api.removeCancellation(row.id, v.reason); setRemoving(false); setNote(`#${row.id} removed.`); onChanged(); }} />
      )}
    </div>
  );
}

export function Cancellations({ onHome, onSignOut }) {
  const [period, setPeriod] = useQueryParam('period', 'today');
  const [dayA, setDayA] = useQueryParam('from', '');
  const [dayB, setDayB] = useQueryParam('to', '');
  const [plat, setPlat] = useQueryParam('platform', '');
  const [onlyMissing, setOnlyMissing] = useQueryParam('missing', '');
  const [sent, setSent] = useQueryParam('sent', '');   // '' all · 'no' not sent yet · 'yes' sent
  const [q, setQ] = useQueryParam('q', '');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [big, setBig] = useState(null);
  // What each row is doing (an open edit, a step that was refused), for the "?" guide.
  const [rowState, setRowState] = useState({});
  const onRowState = (id, st) => setRowState((m) => {
    const n = { ...m }; if (st && (st.editing || st.failed)) n[id] = st; else delete n[id];
    return n;
  });

  // EST days, always — the PH team reads this from Manila, a day ahead.
  const range = useMemo(() => periodDays(period, estToday(), dayA, dayB), [period, dayA, dayB]);
  async function load() {
    try { setData(await api.cancellations(range)); setError(''); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }
  useEffect(() => { setData(null); load(); }, [range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['cancellations'], load, { mount: false });

  const all = data?.rows || [];
  // Counts per platform for the chips: within the period (and search), before the platform pick.
  const searched = useMemo(() => {
    const t = q.trim().toUpperCase();
    const tk = orderKey(t) || '';
    return all.filter((r) => !t
      || (tk && String(r.order_key || '').includes(tk))
      || [r.sku, r.product, r.sent_by].some((v) => String(v || '').toUpperCase().includes(t))
      || (tk && orderKey(r.sku || '')?.includes(tk)));
  }, [all, q]);
  const counts = useMemo(() => {
    const c = { '': searched.length, none: 0, missing: 0, sentNo: 0, sentYes: 0 };
    for (const r of searched) {
      if (r.platform && PLATFORMS.some((p) => p.key === r.platform)) c[r.platform] = (c[r.platform] || 0) + 1;
      else c.none += 1;
      if (!r.order_number) c.missing += 1;
      if (r.submitted_at) c.sentYes += 1; else c.sentNo += 1;
    }
    return c;
  }, [searched]);
  const rows = useMemo(() => searched.filter((r) => (!plat || (plat === 'none' ? !PLATFORMS.some((p) => p.key === r.platform) : r.platform === plat))
    && (!onlyMissing || !r.order_number)
    && (!sent || (sent === 'yes') === !!r.submitted_at)), [searched, plat, onlyMissing, sent]);

  // "Mark everything shown": the rows on screen that have a number and no tick yet. For the end
  // of a shift — pick the platform, paste its /msg list to the marketplace, mark what is shown.
  const canMark = useMemo(() => rows.filter((r) => r.order_number && !r.submitted_at), [rows]);

  function downloadCsv() {
    const blob = new Blob([cancellationsCsv([...rows].reverse())], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const span = range.from && range.to ? (range.from === range.to ? range.from : `${range.from}_to_${range.to}`) : range.from ? `from-${range.from}` : range.to ? `to-${range.to}` : 'all';
    a.href = url; a.download = `cancellations-${plat || 'all'}-${span}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const choosePeriod = (v) => {
    setPeriod(v);
    if (v === 'day' && !dayA) setDayA(estToday());
    if (v === 'range' && !dayA) { setDayA(periodDays('7', estToday()).from); setDayB(estToday()); }
  };
  // The calendar. One day is the usual question ("what was sent on the 21st?"); "to" widens it.
  const isSpan = range.from !== range.to;
  const oneDay = (isSpan ? range.to : range.from) || estToday();
  const pickFrom = (v) => {
    if (!v) return setPeriod('today');
    setDayA(v);
    if (period === 'range') return;
    setDayB(''); setPeriod('day');
  };
  const pickTo = (v) => {
    const a = range.from || v || estToday();
    setDayA(a);
    if (!v) { setDayB(''); return setPeriod('day'); }
    setDayB(v); setPeriod('range');
  };
  const stepDay = (n) => {
    const d = addDaysYmd(oneDay, n);
    if (d > estToday()) return;
    setDayA(d); setDayB(''); setPeriod('day');
  };
  const chips = [['', 'All'], ...PLATFORMS.map((p) => [p.key, p.label]), ['none', 'No platform']]
    .filter(([k]) => k === '' || counts[k] || plat === k);

  return (
    <div className="app cx-page">
      <TopBar title="Order Cancellations" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm cx-lede">
          Every order sent to cancel, as recorded. <b>To send:</b> in Telegram (🔔 Alerts → Connect Telegram, once), send the
          platform — <code>/alias</code> <code>/stockx</code> <code>/ebay</code> <code>/temu</code> <code>/tiktok</code>{' '}
          <code>/shein</code> <code>/sg</code> (Stadium Goods) <code>/kc</code> (Kicks Crew) — then the photo(s). The bot records
          each order and answers once, under your photos, with the order numbers and shoes. Or type it:{' '}
          <code>/alias 206557037 DD1391-100 9.5</code>. Dates are by the EST day the photo was sent.
        </p>
        <div className="cx-filters" data-guide="cx-period">
          <select className="input" value={period} onChange={(e) => choosePeriod(e.target.value)} aria-label="Period">
            {CX_PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {/* The calendar is always there: pick a day; a second day ("to") is optional. */}
          <div className="cx-days">
            <button type="button" className="btn sm ghost" onClick={() => stepDay(-1)} aria-label="Previous day" title="Previous day">‹</button>
            <input type="date" className="input" value={range.from || ''} max={estToday()} onChange={(e) => pickFrom(e.target.value)} aria-label="Day (EST)" title="Pick a day (EST)" />
            <button type="button" className="btn sm ghost" onClick={() => stepDay(1)} disabled={oneDay >= estToday()} aria-label="Next day" title="Next day">›</button>
            <span className="muted xs">to</span>
            <input type="date" className={`input ${isSpan ? '' : 'cx-day-off'}`} value={isSpan ? range.to || '' : ''} max={estToday()} onChange={(e) => pickTo(e.target.value)} aria-label="To (EST), optional" title="Optional — a last day, to see a range" />
          </div>
          <span className="muted xs cx-span">
            {range.from && range.to ? (range.from === range.to ? range.from : `${range.from} → ${range.to}`) : range.from ? `from ${range.from}` : range.to ? `to ${range.to}` : 'all time'} (EST)
          </span>
          <input className="input cx-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order # or SKU" aria-label="Search" />
          <button type="button" className="btn sm" onClick={() => { setNote(''); setAdding(true); }}>+ Add by hand</button>
          <button type="button" className="btn sm" disabled={!rows.length} onClick={downloadCsv}>⬇ CSV</button>
        </div>
        <div className="cx-filters mt" data-guide="cx-chips">
          <div className="seg sm" role="tablist" aria-label="Platform">
            {chips.map(([k, l]) => (
              <button key={k || 'all'} type="button" role="tab" aria-selected={plat === k} className={`seg-btn ${plat === k ? 'on' : ''}`} onClick={() => setPlat(k)}>
                {l} ({counts[k] || 0})
              </button>
            ))}
          </div>
          <button type="button" aria-pressed={!!onlyMissing} className={`btn sm ${onlyMissing ? 'primary' : 'ghost'}`}
            onClick={() => setOnlyMissing(onlyMissing ? '' : '1')} disabled={!counts.missing && !onlyMissing}>
            No order # read ({counts.missing})
          </button>
          <button type="button" aria-pressed={sent === 'no'} className={`btn sm ${sent === 'no' ? 'primary' : 'ghost'}`}
            onClick={() => setSent(sent === 'no' ? '' : 'no')}>
            Not sent yet ({counts.sentNo})
          </button>
          <button type="button" aria-pressed={sent === 'yes'} className={`btn sm ${sent === 'yes' ? 'primary' : 'ghost'}`}
            onClick={() => setSent(sent === 'yes' ? '' : 'yes')}>
            ✓ Sent to platform ({counts.sentYes})
          </button>
          <button type="button" className="btn sm" data-guide="cx-mark-all" disabled={!canMark.length || canMark.length > 200}
            title={canMark.length > 200 ? 'More than 200 shown — narrow it by platform or day first' : 'Our own record only — nothing is sent to the platform'}
            onClick={() => { setNote(''); setMarkingAll(true); }}>
            ✓ Mark all {canMark.length} shown as sent
          </button>
          {/* A phone has no hover title: the reason the button is off is said on the page. */}
          {(!canMark.length || canMark.length > 200) && rows.length > 0 && <span className="muted xs" data-testid="cx-mark-all-why">{canMark.length > 200
            ? 'More than 200 shown — narrow it by platform or day first.'
            : 'No line that is shown can be marked: each one is already marked as sent, or has no order number.'}</span>}
        </div>
        {data?.capped && <div className="error mt" data-testid="cx-capped">Showing the newest {all.length} only — pick a shorter period to see the rest.</div>}
        {error && <div className="error mt" data-testid="cx-error">{error}</div>}
        {note && <div className="ok mt" role="status">{note}</div>}
      </div>

      <div className="card" data-guide="cx-list">
        {/* A read that failed is not "Loading…" for ever: it says so, with a way to read again. */}
        {!data ? (error
          ? <p className="muted" data-testid="cx-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={() => { setError(''); load(); }}>↻ Try again</button></p>
          : <p className="muted" data-testid="cx-loading">Loading…</p>) : !rows.length ? (
          <p className="muted" data-testid="cx-empty">{all.length ? 'Nothing matches these filters.' : 'Nothing recorded in this period.'}</p>
        ) : rows.map((r) => (
          <Row key={r.id} row={r} me={data.me} onChanged={load} onOpenPhoto={setBig} onState={onRowState} setNote={setNote} />
        ))}
      </div>

      {/* The "?" guide (docs/context/page-guide.md). A dialog of the page closes it. */}
      <PageGuide name="Order Cancellations" help={CANCELLATIONS_HELP} tour={cancellationsTour}
        closeSignal={(big ? 1 : 0) + (markingAll ? 2 : 0) + (adding ? 4 : 0)}
        helpKey={cancellationsHelpKey({ loaded: !!data, error: !!error, all: all.length, rows: rows.length,
          editing: Object.values(rowState).some((x) => x.editing), rowFailed: Object.values(rowState).some((x) => x.failed),
          q: !!q.trim(), filtered: !!plat || !!onlyMissing || !!sent, capped: !!data?.capped,
          missing: rows.filter((r) => !r.order_number).length, toMark: canMark.length })} />
      {big && (
        <div className="modal-overlay" onClick={() => setBig(null)}>
          <div className="cx-big" role="dialog" aria-modal="true" aria-label="Photo">
            <img src={big} alt="The photo that was sent" />
          </div>
        </div>
      )}
      {markingAll && (
        <FormModal title={`Mark ${canMark.length} as sent?`}
          message={`Every order shown that has a number and isn't marked yet${plat && plat !== 'none' ? ` (${platformLabel(plat)})` : ''}: ${canMark.slice(0, 6).map((r) => `#${r.order_number}`).join(', ')}${canMark.length > 6 ? ` and ${canMark.length - 6} more` : ''}. Only once the platform has been asked to cancel them. Our own record — nothing is sent anywhere, and Undo sent takes one back.`}
          submitLabel={`Mark ${canMark.length} as sent`}
          onClose={() => setMarkingAll(false)}
          onSubmit={async () => {
            const out = await api.markCancellationsSent(canMark.map((r) => r.id));
            setMarkingAll(false); setNote(`${out.changed.length} marked as sent.`); load();
          }} />
      )}
      {adding && (
        <FormModal title="Add an order to cancel"
          message="For a picture that never reached Telegram. When the number is one of our orders, the shoe is filled in from it."
          submitLabel="Add"
          fields={[
            { name: 'platform', label: 'Platform', type: 'select', value: '', options: [{ value: '', label: '— pick —' }, ...PLATFORMS.map((p) => ({ value: p.key, label: p.label }))] },
            { name: 'order_number', label: 'Order number', required: true, maxLength: 60 },
            { name: 'product', label: 'Shoe name', maxLength: 200 },
            { name: 'sku', label: 'SKU', maxLength: 40 },
            { name: 'size', label: 'Size', maxLength: 20 },
            { name: 'reason', label: 'Reason', maxLength: 300 },
          ]}
          onClose={() => setAdding(false)}
          onSubmit={async (v) => {
            const r = await api.saveCancellation(v);
            setAdding(false); setNote(`Added as #${r.row.id}.`); load();
          }} />
      )}
    </div>
  );
}
