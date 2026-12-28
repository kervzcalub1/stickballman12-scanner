// Shared presentational components used across screens: chrome (TopBar, clock),
// status/sync indicators, modals (Modal, HistoryModal, PreferencesModal), the
// calendar switcher, size chips, the Yes/No flag control, the label print dialog,
// and the rescale reported-vs-actual table.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { STATUS_MAP, statusLabel } from '../statuses.js';
import { EST_FMT, PH_DATETIME, estDate, periodLabel, shiftAnchor } from '../lib/format.js';
import { SYNC_FIELDS, sumQty } from '../lib/constants.js';
import { eventLabel, dedupeEvents, eventPhotos } from '../lib/history.js';
import { Icon, NavIcon } from './NavIcons.jsx';
import { onLiveState } from '../lib/live.js';
import { compareSizes } from '../lib/codes.js';
import { itemSiteLabel } from '../lib/inboundSites.js';
import { priceBasisChip } from '../lib/ph.js';
import { useQueryParam } from '../lib/urlstate.js';
import { AlertsPanel } from './AlertsPanel.jsx';
import { LABEL_STOCKS, buildLabelPdf, dispatchPdf, isTouchPrint, canSharePdf, isChunkLoadError } from '../lib/labelPdf.js';

// Live clock, always rendered in US Eastern with a literal "EST" suffix so the
// PH team (in PH time) is never confused about which timezone a time is in.
export function EstClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  // The live-update stream's state (live-updates.md), as a dot beside the clock: green
  // while this page updates itself, amber while it is reconnecting — the one case where
  // what is on screen may be behind, which is worth knowing before acting on it.
  const [live, setLive] = useState('off');
  useEffect(() => onLiveState(setLive), []);
  const liveTitle = live === 'live' ? 'Live — this page updates by itself'
    : live === 'down' ? 'Reconnecting — this page may be behind until it is back'
      : live === 'connecting' ? 'Connecting for live updates…' : '';
  return (
    <span className="topbar-clock" title="US Eastern time">
      {live !== 'off' && <span className={`live-dot live-dot--${live}`} title={liveTitle} aria-label={liveTitle} role="img" />}
      {EST_FMT.format(now)} EST
    </span>
  );
}

// Item-status pill driven by the central status map (soft colors).
export function StatusPill({ status }) {
  const s = STATUS_MAP[status];
  return <span className="status-pill" style={s ? { color: s.fg, background: s.bg } : undefined}>{statusLabel(status)}</span>;
}

// PH-Team sync indicators surfaced in the admin/warehouse views: Intelligent
// Inventory + Alias / StockX / Shopify. `compact` shows only the lit ones (for a
// list row); otherwise all four show, dim when not yet done.
//
// Three states, not two. A grouped row's flag is an all-units AND, so a SKU
// received in two waves — sizes 7-9 listed, 10-12 scanned in later — went dark
// again the moment the new pairs joined the group, reading exactly like a SKU
// nobody had touched. When the caller passes a group carrying `flagCounts` (the
// per-flag unit tally from groupPhRows/groupPhSized), a flag that covers some but
// not all of the units renders "partial" with the fraction, so the row says 3/6
// instead of silently understating what's already live.
export function SyncBadges({ item, compact, goatOnly }) {
  const counts = item.flagCounts || null;
  const total = Number(item.qty) || 0;
  const covered = (k) => (counts && total ? counts[k] : (item[k] ? total : 0));
  const isPartial = (k) => !!counts && total > 1 && counts[k] > 0 && counts[k] < total;
  // Compact = the lit ones only, and a partly-listed flag counts as lit (hiding it
  // is what loses the information this whole state exists to surface).
  let fields = compact ? SYNC_FIELDS.filter(([k]) => item[k] || isPartial(k)) : SYNC_FIELDS;
  // "GOAT only" shoes list to Alias and nowhere else — II/StockX/Shopify don't apply.
  if (goatOnly) fields = fields.filter(([k]) => k === 'synced_alias');
  if (!fields.length) return null;
  return (
    <span className="sync-badges">
      {fields.map(([k, ab, label]) => {
        const part = isPartial(k);
        return (
          <span key={k} className={`sync-badge ${item[k] ? 'on' : part ? 'part' : ''}`}
            title={part ? `${label}: ${covered(k)} of ${total} units — the rest still to do`
              : `${label}: ${item[k] ? 'added / synced' : 'not yet'}`}>
            {ab}{part && <span className="sync-badge-frac">{covered(k)}/{total}</span>}
          </span>
        );
      })}
    </span>
  );
}

// Where a pair came from, when that changes how it's handled. Only the two
// PH-excluded kinds get a chip — ordinary received/rescaled stock is the 95% case
// and tagging it too would just add noise to every row. So no chip = normal stock.
// `mixed` is for a grouped row where only SOME of the units are that kind.
export function IntakeChip({ kind, mixed }) {
  if (kind === 'existing')
    return (
      <span className="inv-existing-chip" title="Existing stock — counted in from the shelves, predates this system and was already listed to II and the stores">
        {mixed ? 'Part existing' : 'Existing'}
      </span>
    );
  if (kind === 'instore')
    return (
      <span className="inv-instore-chip" title="Bought in-store — listed to Alias by hand, never through the PH team">
        {mixed ? 'Part in-store' : 'In-store'}
      </span>
    );
  return null;
}

// Full-screen viewer for one or more photos (defect-issue photos in history).
export function PhotoLightbox({ photos, onClose }) {
  if (!photos?.length) return null;
  return createPortal(
    <div className="lightbox-overlay" onClick={onClose}>
      <div className="lightbox" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="btn icon ghost lightbox-close" onClick={onClose} aria-label="Close">×</button>
        <div className="lightbox-imgs">
          {photos.map((url, i) => <img key={`${url}-${i}`} src={url} alt={`photo ${i + 1}`} />)}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// A history timeline line + a "view photos" button when the event has photos.
// Shared by the History modal and the Inventory detail view.
export function HistoryLine({ event, onViewPhotos }) {
  const photos = eventPhotos(event);
  return (
    <>
      <div>
        {eventLabel(event)}
        {photos.length > 0 && (
          <button type="button" className="btn xs ghost tl-photos" onClick={() => onViewPhotos(photos)}>
            <Icon name="camera" /> {photos.length} photo{photos.length === 1 ? '' : 's'}
          </button>
        )}
      </div>
    </>
  );
}

// Read-only change history for a PH grid line (its VINs) — who changed what, when.
// Visible to PH team, warehouse, and admin.
export function HistoryModal({ vins, title, onClose }) {
  const [state, setState] = useState({ loading: true, events: [], provenance: [], error: '' });
  const [lightbox, setLightbox] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.itemHistory(vins)
      .then((d) => { if (!cancelled) setState({ loading: false, events: dedupeEvents(d.events || []), provenance: d.provenance || [], error: '' }); })
      .catch((e) => { if (!cancelled) setState({ loading: false, events: [], provenance: [], error: e.message || 'Failed to load history.' }); });
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A size line can hold several pairs, and they need not have arrived together — two
  // identical shoes can come from different parcels and different orders. Group the
  // identical stories into one block each, and name the VINs it covers, rather than
  // printing one line per pair or (worse) one line for all of them.
  const provGroups = [];
  for (const p of state.provenance) {
    const key = `${p.batch_code}|${p.tracking}|${p.po_code}|${p.box_number}`;
    const found = provGroups.find((g) => g.key === key);
    if (found) found.vins.push(p.vin);
    else provGroups.push({ key, p, vins: [p.vin] });
  }
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal hist-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">History — {title}</h3>
        {provGroups.length > 0 && (
          <div className="hist-prov">
            {provGroups.map((g) => (
              <div className="hist-prov-block" key={g.key}>
                {provGroups.length > 1 && (
                  <div className="muted xs hist-prov-vins">{g.vins.join(', ')}</div>
                )}
                <Provenance p={g.p} compact />
              </div>
            ))}
          </div>
        )}
        {state.loading ? <p className="muted">Loading…</p>
          : state.error ? <div className="error">{state.error}</div>
            : !state.events.length ? <p className="muted">No history yet.</p>
              : (
                <div className="timeline hist-timeline">
                  {state.events.map((e) => (
                    <div className="tl-item" key={e.id}>
                      <div className="tl-dot" />
                      <div className="tl-body">
                        <HistoryLine event={e} onViewPhotos={setLightbox} />
                        <div className="muted sm">{PH_DATETIME.format(new Date(e.created_at))} EST{e.vin ? ` · ${e.vin}` : ''}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
        <div className="modal-actions"><button className="btn ghost" onClick={onClose}>Close</button></div>
        <PhotoLightbox photos={lightbox} onClose={() => setLightbox(null)} />
      </div>
    </div>,
    document.body,
  );
}

// Lightweight result dialog used to confirm a success or surface a failure.
// Click the backdrop or press Escape to dismiss.
export function Modal({ type, title, message, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal ${type}`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`modal-icon ${type}`}>{type === 'success' ? '✓' : type === 'warn' ? '!' : '✕'}</div>
        <h3 className="modal-title">{title}</h3>
        <p className="modal-msg">{message}</p>
        <div className="modal-actions">{children}</div>
      </div>
    </div>
  );
}

/**
 * A floating form modal — the replacement for `window.prompt`.
 *
 * A native prompt was doing real work on the money screens, and it was the wrong tool
 * three ways: it can't be styled, it can't hold two questions at once (so starting a
 * buying request meant two system dialogs in a row), and it can't validate — an empty
 * purpose or a blank reason went to the server exactly like a real one.
 *
 * `fields` is a list of { name, label, type, placeholder, hint, required, value }.
 * `onSubmit` gets a plain object keyed by field name and may be async; the modal stays
 * open and disabled while it runs, so a slow save can't be double-tapped.
 *
 * Deliberately NOT auto-focused. On iOS Safari a programmatic focus sets DOM focus but
 * suppresses the keyboard, which reads as "the keyboard randomly won't show" — and the
 * people using this are standing in a shop on a phone.
 */
export function FormModal({
  title, message, fields = [], submitLabel = 'Save', danger = false,
  onSubmit, onClose,
}) {
  const [vals, setVals] = useState(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const set = (name, v) => setVals((s) => ({ ...s, [name]: v }));

  async function submit(e) {
    e?.preventDefault?.();
    if (busy) return;
    // Required means non-blank, not merely present — " " is not a reason.
    const missing = fields.find((f) => f.required && !String(vals[f.name] ?? '').trim());
    if (missing) return setErr(`${missing.label} is needed.`);
    setErr(''); setBusy(true);
    try { await onSubmit(vals); }
    catch (e2) { setErr(e2?.message || 'That did not go through.'); setBusy(false); }
  }

  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <form className="modal form-modal" role="dialog" aria-modal="true"
        onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="modal-title">{title}</h3>
        {message && <p className="modal-msg">{message}</p>}
        <div className="form-modal-fields">
          {fields.map((f) => (
            <label key={f.name} className="form-modal-label">
              <span>{f.label}{f.required && <i className="form-modal-req" aria-hidden="true">*</i>}</span>
              {f.type === 'textarea' ? (
                <textarea className="input" rows={f.rows || 3} value={vals[f.name] ?? ''}
                  placeholder={f.placeholder || ''} maxLength={f.maxLength || 500} disabled={busy}
                  onChange={(e) => set(f.name, e.target.value)} />
              ) : f.type === 'select' ? (
                // A closed set of answers is a select, not a free-text box somebody has
                // to spell right — "how did this end" and "which funding route" are both
                // decisions, and a typo in either changes what the closing conditions ask.
                <select className="input" value={vals[f.name] ?? ''} disabled={busy}
                  onChange={(e) => set(f.name, e.target.value)}>
                  {(f.options || []).map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : (
                <input className="input" type={f.type || 'text'} value={vals[f.name] ?? ''}
                  placeholder={f.placeholder || ''} maxLength={f.maxLength || 200} disabled={busy}
                  inputMode={f.type === 'number' ? (f.step ? 'decimal' : 'numeric') : undefined}
                  // Without a step, a number input rejects 8.25 on submit with the
                  // browser's own "please enter a valid value" and no field ever says why.
                  min={f.min} max={f.max} step={f.step}
                  onChange={(e) => set(f.name, e.target.value)} />
              )}
              {f.hint && <i className="form-modal-hint">{f.hint}</i>}
            </label>
          ))}
        </div>
        {err && <div className="error mt">{err}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy}>
            {busy ? 'Working…' : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

// A labelled bare-number box with either a $ in front or a % behind — the shape every
// register-stack field takes. Lived on the Payout Calculator until the buying request's
// cost stack needed exactly the same seven boxes; two copies of a money input is how the
// two screens start disagreeing about what "blank" means.
export function NumField({ label, value, onChange, prefix, suffix, placeholder = '0', hint, disabled }) {
  return (
    <label className="pc-field">
      <span className="pc-field-label">{label}</span>
      <span className={`pc-input-wrap${prefix ? ' has-prefix' : ''}${suffix ? ' has-suffix' : ''}`}>
        {prefix ? <span className="pc-affix" aria-hidden="true">{prefix}</span> : null}
        <input
          type="number" min="0" step="0.01" inputMode="decimal" placeholder={placeholder}
          value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        {suffix ? <span className="pc-affix suffix" aria-hidden="true">{suffix}</span> : null}
      </span>
      {hint ? <span className="pc-field-hint muted sm">{hint}</span> : null}
    </label>
  );
}

// The PH workspace provides this so every PH sub-page's TopBar can offer a "Pages" menu —
// jump straight from New Inventory to Costs without the round trip through Home. The
// staff app provides nothing, so its TopBar is unchanged. Value: { page, sections,
// badge(key) → number|null, go(key) }.
export const PageNavContext = createContext(null);

function PagesMenu({ nav }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="pages-menu" ref={ref}>
      <button type="button" className="btn ghost sm pages-menu-btn" aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        <Icon name="menu" /> <span className="pages-menu-label">Pages</span>
      </button>
      {/* Rendered only while open — the titles would otherwise duplicate every page's
          heading in the DOM. */}
      {open && (
        <div className="pages-menu-pop" role="menu">
          {nav.sections.map((s) => (
            <div className="pages-menu-group" key={s.title} data-accent={s.accent}>
              <div className="pages-menu-head">{s.title}</div>
              {s.cards.map((c) => {
                const n = nav.badge(c.key);
                return (
                  <button type="button" role="menuitem" key={c.key}
                    className={`pages-menu-item${c.key === nav.page ? ' on' : ''}`}
                    onClick={() => { setOpen(false); if (c.key !== nav.page) nav.go(c.key); }}>
                    <span className="pages-menu-icon"><NavIcon name={c.icon || c.key} /></span>
                    <span className="pages-menu-name">{c.title}</span>
                    {n > 0 && <span className="pages-menu-count">{Number(n).toLocaleString('en-US')}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TopBar({ title, onHome, onSignOut, right }) {
  // The 🔔 Alerts panel (Telegram alerts + preferences) — here so every app, warehouse,
  // PH and supplier, reaches it the same way. `?alerts=1` survives a refresh.
  const [alertsOpen, setAlertsOpen] = useQueryParam('alerts');
  const nav = useContext(PageNavContext);
  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="/logo.png" alt="" />
        <span>{title || 'Stickballman12'}</span>
      </div>
      <EstClock />
      <div className="topbar-actions">
        {right}
        {nav && onHome && <PagesMenu nav={nav} />}
        {onHome && <button className="btn ghost sm" onClick={onHome}>← Home</button>}
        <button type="button" className="btn ghost sm topbar-bell" aria-label="Alerts" title="Alerts"
          onClick={() => setAlertsOpen('1')}><Icon name="bell" /></button>
        <button className="btn ghost sm" onClick={onSignOut}>Sign out</button>
      </div>
      {alertsOpen === '1' && createPortal(<AlertsPanel onClose={() => setAlertsOpen('')} />, document.body)}
    </header>
  );
}

// Small count pills under a home card. `badges` = [[label, n], …]; only n>0 show.
export function CardBadges({ badges }) {
  // Each badge: [label, count, variant?] — variant 'ok' (green) | default (amber).
  const shown = (badges || []).filter(([, n]) => Number(n) > 0);
  if (!shown.length) return null;
  return (
    <span className="card-badges">
      {shown.map(([label, n, variant]) => (
        <span key={label} className={`card-badge${variant ? ` card-badge--${variant}` : ''}`}>{label} {n}</span>
      ))}
    </span>
  );
}

// Progress bar for any waiting process. Pass `value` (0–1) for real/determinate
// progress, or `indeterminate` for a moving bar when the total isn't known. `label`
// is optional text under the bar (e.g. "Rendering 3 of 7 slides…").
export function ProgressBar({ value, label, indeterminate = false }) {
  const pct = Math.max(0, Math.min(1, Number(value) || 0)) * 100;
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(pct)}>
      <div className="progress-track">
        <div className={`progress-fill${indeterminate ? ' indet' : ''}`}
          style={indeterminate ? undefined : { width: `${pct}%` }} />
      </div>
      {label && <div className="progress-label muted sm">{label}</div>}
    </div>
  );
}

// Shipment tracking as a milestone timeline — the full checkpoint history (newest first)
// from 17TRACK. A connecting line runs down the nodes; the latest checkpoint is emphasized
// (green check on delivery, otherwise an accent node with a soft pulse), earlier ones dim.
// EST, not the viewer's timezone: every other time on this page is EST, and a
// checkpoint quietly rendered in Manila time reads as the parcel moving 12 hours off.
const EVENT_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const fmtEventTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${EVENT_TIME.format(d)} EST`;
};
export function TrackingTimeline({ events, status }) {
  const list = Array.isArray(events) ? events.filter((e) => e && (e.description || e.time)) : [];
  if (!list.length) return null;
  const isDeliveredStage = (e, top) => /deliver/i.test(e?.stage || '') || (top && /deliver/i.test(status || ''));
  return (
    <ol className="tl" aria-label="Tracking history">
      {list.map((e, i) => {
        const top = i === 0;
        const delivered = isDeliveredStage(e, top);
        return (
          <li key={i} className={`tl-row${top ? ' current' : ''}${delivered ? ' delivered' : ''}`}>
            <span className="tl-marker"><span className="tl-dot">{delivered ? '✓' : ''}</span></span>
            <div className="tl-content">
              <div className="tl-desc">{e.description || e.stage || '—'}</div>
              <div className="tl-meta">
                {e.location ? <span className="tl-loc">📍 {e.location}</span> : null}
                {e.time ? <span className="tl-time">{fmtEventTime(e.time)}</span> : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Reusable Day/Week/Month calendar switcher. Controlled: parent owns
// {mode, anchor} and reloads when onChange fires. Pages compute from/to with
// periodRange(mode, anchor).map(ymd).
// One date box of the Custom range. It keeps what is being typed to itself: a date box is
// EMPTY while a part of it is being retyped or after its own "clear", and a box tied straight
// to the saved date would snap back under the fingers (Codex QA, 2026-12-25). A complete date
// is passed up at once; a box left empty goes back to the saved date when it loses the focus.
function DateBox({ value, onCommit, testid }) {
  const [v, setV] = useState(value || '');
  useEffect(() => { setV(value || ''); }, [value]);
  return (
    <input type="date" value={v} data-testid={testid}
      onChange={(e) => { setV(e.target.value); if (e.target.value) onCommit(e.target.value); }}
      onBlur={() => { if (!v) setV(value || ''); }} />
  );
}

// `custom` (optional): { from, to, onChange(from, to, moved), maxDays } — adds a fourth
// mode, "Custom", whose From / To date boxes replace the ‹ › stepper. Only screens that
// pass it show the button (PH New Inventory, 2026-12-25); the dates are EST days.
export function DateRangeBar({ mode, anchor, onChange, right, custom = null }) {
  const modes = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
  if (custom) modes.push(['custom', 'Custom']);
  return (
    <div className="cal-bar">
      <div className="seg cal-modes" role="group" aria-label="Date range">
        {modes.map(([m, lbl]) => (
          <button key={m} type="button" className={`seg-btn ${mode === m ? 'on' : ''}`} onClick={() => onChange(m, anchor)}>{lbl}</button>
        ))}
      </div>
      {custom && mode === 'custom' ? (
        <div className="cal-nav cal-custom" data-testid="cal-custom">
          <label className="muted sm">From <DateBox value={custom.from} onCommit={(v) => custom.onChange(v, custom.to, 'from')} testid="cal-from" /></label>
          <label className="muted sm">To <DateBox value={custom.to} onCommit={(v) => custom.onChange(custom.from, v, 'to')} testid="cal-to" /></label>
          <span className="muted sm">EST{custom.maxDays ? ` · up to ${custom.maxDays} days` : ''}</span>
        </div>
      ) : (
        <div className="cal-nav">
          <button type="button" className="btn ghost sm" onClick={() => onChange(mode, shiftAnchor(mode, anchor, -1))} aria-label="Previous">‹</button>
          <span className="cal-label">{periodLabel(mode, anchor)}</span>
          <button type="button" className="btn ghost sm" onClick={() => onChange(mode, shiftAnchor(mode, anchor, 1))} aria-label="Next">›</button>
          <button type="button" className="btn ghost sm" onClick={() => onChange(mode, new Date())}>Today</button>
        </div>
      )}
      {right}
    </div>
  );
}

// Sizes as discrete chips (clearer than a run-on string when there are many).
// With `onPick`, each chip is a button that narrows the group to that size (Inventory);
// `active` marks the size currently picked. Without it the chips are plain text (PH).
// `minus`: { [size]: n } — pairs of that size pulled AFTER they were listed (removed or not
// sellable): shown as a red "−n" beside the count, so PH sees what to take off the platforms.
export function SizesQty({ sizes, onPick = null, active = null, minus = null }) {
  if (!sizes || !sizes.length) return <span className="muted">—</span>;
  return (
    <span className="szq">
      {sizes.map((s) => onPick ? (
        <button type="button" className={`szq-chip pick ${active === s.size ? 'on' : ''}`} key={s.size}
          aria-pressed={active === s.size} title={active === s.size ? 'Show every size' : `Show only size ${s.size}`}
          onClick={(e) => { e.stopPropagation(); onPick(s.size); }}>
          <span className="szq-size">{s.size}</span><span className="szq-qty">×{s.qty}</span>
        </button>
      ) : (
        <span className="szq-chip" key={s.size}><span className="szq-size">{s.size}</span><span className="szq-qty">×{s.qty}</span>{minus?.[s.size] ? <span className="szq-minus" title={`${minus[s.size]} pair${minus[s.size] === 1 ? '' : 's'} of this size removed or not sellable after listing — take ${minus[s.size] === 1 ? 'it' : 'them'} off the platforms`}>−{minus[s.size]}</span> : null}</span>
      ))}
    </span>
  );
}

// Edit-mode price / global-indicator field. Money inputs used to share the
// exact background of the panel they sat in (--panel-2 on --panel-2), so a
// blank "fill me in" field for brand-new inventory read as invisible. A
// contrasting background + leading "$" + placeholder make it unmistakable.
// `onChange` is passed STRAIGHT to the <input>, so it receives the EVENT, not the value:
// callers write `onChange={(e) => setX(e.target.value)}`. Passing a bare setter stores the
// event object instead of a number, and the failure is silent — the box looks like it
// took the input while everything computed from it quietly becomes NaN.
export function PriceInput({ value, onChange, className = '', ...rest }) {
  return (
    <span className="ph-price-wrap">
      <span className="ph-price-prefix" aria-hidden="true">$</span>
      <input
        className={`ph-price ${className}`.trim()}
        type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00"
        value={value} onChange={onChange} {...rest}
      />
    </span>
  );
}

// Small chip beside an indicator that came from below rank 1 of the pricing
// hierarchy — "WY", "LOW", "LAST·WY" and so on, so PH can see at a glance WHICH
// level priced the size. Nothing renders for the plain consigned Global Indicator
// (the normal case) or for a hand-typed price. Shared by the PH grid and the
// Rescale Requests listing editor. See docs/context/ph-report.md.
export function BasisChip({ basis }) {
  const chip = priceBasisChip(basis);
  if (!chip) return null;
  return <span className={`ph-basis-chip ph-basis-${chip.tone}`} title={chip.title}>{chip.short}</span>;
}

export function YesNo({ value, editing, onChange, count, total }) {
  // Same three-state story as SyncBadges, one level down: a size holding two pairs
  // with only one of them listed rolls up to "No", which reads as untouched. Show
  // the fraction instead. (Edit mode stays a plain checkbox — like the "~" mixed
  // cost/price beside it, submitting applies one value to every unit of the size.)
  if (!editing) {
    if (total > 1 && count > 0 && count < total) {
      return <span className="ph-yn part" title={`${count} of ${total} units — the rest still to do`}>{count}/{total}</span>;
    }
    return <span className={`ph-yn ${value ? 'yes' : 'no'}`}>{value ? 'Yes' : 'No'}</span>;
  }
  // Edit mode: a colored checkbox (blue = checked/yes, red = unchecked/no) — a
  // ✓/✕ glyph marks the state too (color alone isn't enough contrast/signal).
  // Wrapped in a <label> so the tap target is bigger than the visible control
  // (native browser behavior — clicking anywhere in the label toggles the
  // nested checkbox, no JS needed) — mobile-friendly without a huge glyph.
  return (
    <label className="ph-yn-hit" title={value ? 'Yes' : 'No'}>
      <input type="checkbox" className={`ph-yn-check ${value ? 'yes' : 'no'}`} checked={!!value}
        onChange={(e) => onChange(e.target.checked)} aria-label={value ? 'Yes' : 'No'} />
    </label>
  );
}

// Small square shoe thumbnail for list rows — the SKU's listing photo (side view
// preferred, chosen server-side), falling back to the app logo when there are no
// listing photos (or the image fails to load). When `onOpen` is given AND a photo
// exists, it renders as a button (opens the photo viewer/download).
export function ShoeThumb({ url, onOpen, size = 36 }) {
  const [broken, setBroken] = useState(false);
  const hasPhoto = !!url && !broken;
  const img = (
    <img className={`shoe-thumb${hasPhoto ? '' : ' is-logo'}`} src={hasPhoto ? url : '/logo.png'} alt=""
      loading="lazy" width={size} height={size} onError={() => setBroken(true)} />
  );
  // Clickable whenever the caller offers a viewer (it gates onOpen on photo_count>0),
  // even if there's no representative `url` — e.g. a SKU with only extra1/extra2
  // photos has photo_count>0 but photo_url=null, and must still be openable.
  if (onOpen) {
    return (
      <button type="button" className="shoe-thumb-btn" title="View / download listing photos"
        onClick={(e) => { e.stopPropagation(); onOpen(); }}>{img}</button>
    );
  }
  return <span className="shoe-thumb-wrap">{img}</span>;
}

// A remote product photo (Shopify / eBay / SHEIN CDN) for list rows, with an empty grey
// square when there is none or it fails to load. The eBay and SHEIN pages each had their
// own copy (`Thumb`); new screens use this one.
export function RemoteThumb({ src, alt = '', className = 'ebl-thumb' }) {
  const [bad, setBad] = useState(false);
  return src && !bad
    ? <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
    : <span className={`${className} ebl-thumb-empty`} aria-hidden="true" />;
}

// Full-screen single-image preview with zoom in/out/reset. Works for both remote
// URLs and local object: URLs. Zoom widens the image inside a scrollable viewport
// (so panning is native scroll/touch on every device); double-click toggles 1x↔2x.
// Esc / +/- are wired; click the backdrop to close.
// Optional `onPrev`/`onNext` (falsy = hidden) add left/right browsing through a set.
// `thumbs` (optional) draws a strip of thumbnails under the image — `[{ url, label }]`
// with `index` marking the one on screen and `onSelect(i)` jumping to another. For a
// pile of gift-card photos that is the difference between "next, next, next" and
// picking the one you want. `onDownload` adds a download button to the bar.
export function ImageZoomModal({ url, label, onClose, onPrev, onNext, thumbs = null, index = -1, onSelect, onDownload }) {
  const [scale, setScale] = useState(1);
  const MIN = 1; const MAX = 4; const STEP = 0.5;
  const zoomIn = () => setScale((s) => Math.min(MAX, +(s + STEP).toFixed(2)));
  const zoomOut = () => setScale((s) => Math.max(MIN, +(s - STEP).toFixed(2)));
  const reset = () => setScale(1);
  useEffect(() => { setScale(1); }, [url]); // reset zoom when the image changes
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') zoomIn();
      else if (e.key === '-' || e.key === '_') zoomOut();
      else if (e.key === '0') reset();
      else if (e.key === 'ArrowLeft' && onPrev) onPrev();
      else if (e.key === 'ArrowRight' && onNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);
  if (!url) return null;
  return createPortal(
    <div className="modal-overlay izm-overlay" onClick={onClose}>
      <div className="izm" role="dialog" aria-modal="true" aria-label={label || 'Image preview'} onClick={(e) => e.stopPropagation()}>
        <div className="izm-bar">
          <span className="izm-label">{label || ''}</span>
          <div className="izm-tools">
            <button type="button" className="btn icon ghost" onClick={zoomOut} disabled={scale <= MIN} title="Zoom out" aria-label="Zoom out">−</button>
            <span className="izm-scale">{Math.round(scale * 100)}%</span>
            <button type="button" className="btn icon ghost" onClick={zoomIn} disabled={scale >= MAX} title="Zoom in" aria-label="Zoom in">+</button>
            <button type="button" className="btn icon ghost" onClick={reset} disabled={scale === 1} title="Reset zoom" aria-label="Reset zoom">⤢</button>
            {onDownload && <button type="button" className="btn icon ghost" onClick={onDownload} title="Download" aria-label="Download">⤓</button>}
            <button type="button" className="btn icon ghost" onClick={onClose} title="Close" aria-label="Close">×</button>
          </div>
        </div>
        <div className={`izm-viewport ${scale > 1 ? 'zoomed' : ''}`} onDoubleClick={() => setScale((s) => (s > 1 ? 1 : 2))}>
          {onPrev && <button type="button" className="izm-nav prev" onClick={onPrev} title="Previous" aria-label="Previous">‹</button>}
          <img src={url} alt={label || ''} className={`izm-img ${scale > 1 ? 'zoomed' : ''}`}
            style={scale > 1 ? { width: `${scale * 100}%` } : undefined} draggable={false} />
          {onNext && <button type="button" className="izm-nav next" onClick={onNext} title="Next" aria-label="Next">›</button>}
        </div>
        {thumbs && thumbs.length > 1 && (
          <div className="izm-thumbs" role="tablist" aria-label="Images">
            {thumbs.map((t, i) => (
              <button key={i} type="button" role="tab" aria-selected={i === index}
                className={`izm-thumb${i === index ? ' current' : ''}`}
                title={t.label || `Image ${i + 1}`} onClick={() => onSelect?.(i)}>
                {t.url ? <img src={t.url} alt="" draggable={false} /> : <span className="izm-thumb-ph">{t.label?.slice(0, 3) || '…'}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Copy `text` to the clipboard; falls back to a hidden <textarea> + execCommand
// when the async Clipboard API is unavailable (older browser / insecure origin).
export async function copyToClipboard(text) {
  const s = String(text ?? '');
  if (!s) return false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(s); return true; }
  } catch { /* fall through to legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

// Inline click-to-copy text. Clicking copies `text` (defaults to the rendered
// children) and briefly shows a "Copied" cue. Stops propagation so it never
// triggers a parent row's expand/select. Renders plain (non-interactive) when
// there's nothing to copy — e.g. a "—" placeholder.
export function CopyText({ text, children, className = '', title }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const value = text ?? (typeof children === 'string' ? children : '');
  if (!value) return <span className={className}>{children}</span>;
  const onCopy = async (e) => {
    e.stopPropagation();
    if (await copyToClipboard(value)) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    }
  };
  return (
    <span
      role="button" tabIndex={0}
      className={`copytext ${copied ? 'copied' : ''} ${className}`.trim()}
      title={title || `Copy “${value}”`}
      aria-label={`Copy ${value}`}
      onClick={onCopy}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCopy(e); } }}
    >
      {children ?? value}
      <span className="copytext-cue" aria-hidden="true">{copied ? 'Copied ✓' : 'Copy'}</span>
    </span>
  );
}

// Label printing — one step. Picking Print anywhere in the app opens this dialog:
// choose the stock, hit Print, and the PDF goes straight to the printer (desktop)
// or the OS share sheet (phones), which is where Print actually lives on iOS.
//
// There used to be a full-screen on-screen preview of every label here. It was a
// preview of a preview: the warehouse hit Print, read a page of HTML labels, hit
// Print again, landed in Safari's PDF viewer, and had to dig Print out of the
// share menu — three stages before the print dialog. The PDF is the thing that
// prints, so it's the only preview worth showing, and the share sheet / viewer
// shows it. What's left here is the one choice we can't make for them: the stock.
//
// Two label types:
//  • VIN label  — our SBM- barcode (used to track every unit)
//  • UPC label  — the product's box-style barcode (name / size / colorway / SKU)
//    for NO-BOX shoes, recreating the manufacturer's box label so it scans like
//    a normal boxed pair downstream.
// Both are exact-size, one-label-per-page PDFs (see lib/labelPdf.js) — that's what
// makes them come out at the right scale, without the browser's url/date footer,
// on the warehouse's iPhone → Brother QL label printers.

// Why Print failed, shown in the dialog — the one place the user is looking. A
// stale chunk is the common cause and the fix is a reload, so offer the reload
// rather than making them work that out.
function PrintError({ error }) {
  if (!error) return null;
  return (
    <div className="label-error" role="alert">
      <span>{error.message || String(error)}</span>
      {isChunkLoadError(error)
        ? <button className="btn sm" onClick={() => window.location.reload()}>Reload</button>
        : null}
    </div>
  );
}

// Shared body of the print dialog. `kind` is the labelPdf kind ('vin'|'box'|'shelf').
//
// The PDF is built as soon as the dialog opens (and again whenever the stock
// changes) rather than on the Print click, for one hard reason: iOS only allows
// `navigator.share` inside a live user gesture, and awaiting the build spends it.
// Pre-building keeps the Print handler synchronous, which is what buys the share
// sheet. The build is fast enough that "Preparing…" is rarely seen.
function LabelPrintDialog({ kind, items, count, title, defaultStock, filename, onClose }) {
  const [stock, setStock] = useState(defaultStock);
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let dead = false;
    setDoc(null); setError(null);
    buildLabelPdf({ kind, items, stock })
      .then((d) => { if (!dead) setDoc(d); })
      .catch((e) => { if (!dead) setError(e); });
    return () => { dead = true; };
  }, [kind, items, stock]);

  const doPrint = () => {
    if (!doc) return;
    try {
      // Opened here, synchronously, because iOS blocks a `window.open` that comes
      // later — and only when the share sheet isn't available to do the job.
      const preWin = isTouchPrint() && !canSharePdf() ? window.open('', '_blank') : null;
      dispatchPdf(doc, preWin, filename);
      onClose();
    } catch (e) { setError(e); }
  };

  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal print-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{title}</h3>
        <p className="modal-msg">{count} label{count === 1 ? '' : 's'} — one per page, sized to the stock.</p>
        <label className="print-stock">
          <span className="muted xs">Label stock</span>
          <select value={stock} onChange={(e) => setStock(e.target.value)}>
            {Object.entries(LABEL_STOCKS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <PrintError error={error} />
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={doPrint} disabled={!doc || !!error}>
            <Icon name="print" /> {doc ? 'Print' : 'Preparing…'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// `mode`: 'vin' (default — our SBM tracking label) or 'upc' (box-style label with
// the product UPC barcode, used from the No Box page and the Box Labels tool).
export function LabelSheet({ items, onClose, mode = 'vin' }) {
  const list = items || [];
  const upc = mode === 'upc';
  return (
    <LabelPrintDialog
      kind={upc ? 'box' : 'vin'}
      items={list}
      count={list.length}
      title={upc ? 'Print box labels' : 'Print VIN labels'}
      defaultStock={upc ? 'box' : 'rollo'}
      filename={`${upc ? 'box' : 'vin'}-labels.pdf`}
      onClose={onClose}
    />
  );
}

// Blank pre-printed 1ID stickers, straight off the roll. Same one-step print dialog
// as every other label (build the PDF on open so Print stays inside the tap gesture —
// that's what makes the iOS share sheet work), just a different renderer.
export function RawVinLabelSheet({ vins, onClose }) {
  const items = (vins || []).map((v) => ({ vin: typeof v === 'string' ? v : v.vin }));
  return (
    <LabelPrintDialog
      kind="rawvin"
      items={items}
      count={items.length}
      title="Print 1ID stickers"
      defaultStock="rollo"
      filename="1id-stickers.pdf"
      onClose={onClose}
    />
  );
}

// Shelf-location labels — a big name + a CODE128 barcode of the location code, one
// location per label so a single shelf never spills across a sheet.
export function ShelfLabelSheet({ locations, onClose }) {
  const list = locations || [];
  return (
    <LabelPrintDialog
      kind="shelf"
      items={list}
      count={list.length}
      title="Print shelf labels"
      defaultStock="cr80"
      filename="shelf-labels.pdf"
      onClose={onClose}
    />
  );
}

// Remove pairs from inventory — the miscount fix, shared by the warehouse Inventory
// page and the PH New Inventory grid so both behave identically.
//
// It's a QUANTITY editor, not a delete button: each size shows what's on file and
// takes a new count, because "there are 3, not 5" is how the warehouse actually finds
// this — nobody knows which two VINs were the phantom ones. Which pairs leave is
// therefore ours to choose, and we pick the NEWEST first: the most recently scanned
// pairs are the least likely to be shelved, priced or already listed. We then name
// them outright before anything happens, because this cannot be undone from the UI.
// `exact` (Inventory, 2026-12-08): the caller has already picked the VINs — ticked on the
// unit lines — so there is nothing to count down. Every pair passed in goes, the whole list
// is shown, and "newest first" is not applied: when a box was received twice, WHICH sticker
// is not on a shoe is the entire question, and only a person holding the pairs knows.
// `single` (pair's own page, 2026-12-19): one pair, opened by its 1ID — nothing was ticked, so say that.
export function RemoveUnitsModal({ title, sku, units, exact = false, single = false, onClose, onDone }) {
  const sizes = React.useMemo(() => {
    const m = new Map();
    for (const u of units || []) {
      const k = u.size == null || u.size === '' ? '—' : String(u.size);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(u);
    }
    // Newest first within each size — that's the removal order.
    for (const list of m.values()) {
      list.sort((a, b) => (new Date(b.created_at || 0) - new Date(a.created_at || 0))
        || String(b.vin).localeCompare(String(a.vin)));
    }
    return [...m.entries()].sort((a, b) => compareSizes(a[0], b[0]))
      .map(([size, list]) => ({ size, units: list, qty: list.length }));
  }, [units]);

  // keep = how many of that size REMAIN. Starts at the full count (remove nothing).
  const [keep, setKeep] = useState(() => Object.fromEntries(sizes.map((s) => [s.size, s.qty])));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const doomed = exact ? (units || []) : sizes.flatMap((s) => {
    const k = Math.max(0, Math.min(s.qty, Number(keep[s.size] ?? s.qty)));
    return s.units.slice(0, s.qty - k);
  });
  const blockedNow = doomed.filter((u) => u.status === 'sold' || u.status === 'shipped');
  const totalQty = sizes.reduce((n, s) => n + s.qty, 0);
  // Zeroing 13 sizes by hand to clear one shoe is the wrong amount of work, so the
  // whole row goes in one action. It's still the SAME confirm — the VINs are listed
  // and the button says outright that the row is what's leaving.
  const wholeRow = !exact && totalQty > 0 && doomed.length === totalQty;
  const removeAll = () => setKeep(Object.fromEntries(sizes.map((s) => [s.size, 0])));
  const resetAll = () => setKeep(Object.fromEntries(sizes.map((s) => [s.size, s.qty])));

  async function submit() {
    if (!doomed.length || busy) return;
    setBusy(true); setError('');
    try {
      const res = await api.deleteItems(doomed.map((u) => u.vin), reason.trim());
      onDone(res);
    } catch (e) {
      setError(e.message || 'Could not remove those pairs.');
      setBusy(false);
    }
  }

  return createPortal(
    <div className="modal-overlay" onClick={() => { if (!busy) onClose(); }}>
      <div className="modal remove-units" role="dialog" aria-modal="true" aria-label="Remove pairs" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Remove pairs</h3>
        <p className="modal-msg">{title}{sku ? <> · <span className="mono">{sku}</span></> : null}</p>

        {exact && (
          <div className="rm-doomed rm-exact">
            <div className="muted sm">{single ? 'Only this pair will be deleted. Check the VIN against the sticker:' : <>Only the {doomed.length} pair{doomed.length === 1 ? '' : 's'} you ticked will be deleted. Check the VINs against the stickers:</>}</div>
            <ul>
              {doomed.map((u) => (
                <li key={u.vin}>
                  <span className="mono">{u.vin}</span>
                  <span className="muted sm"> · {u.sku || '—'} · US {u.size || '—'}{u.batch_code ? ` · ${u.batch_code}${u.box_number != null ? ` box ${u.box_number}` : ''}` : ''}{(itemSiteLabel(u) || u.location_code) ? ` · ${itemSiteLabel(u) || u.location_code}` : ''}{u.status ? ` · ${statusLabel(u.status)}` : ''}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!exact && <div className="rm-quick">
          <button type="button" className="btn sm ghost danger" onClick={removeAll} disabled={wholeRow}>
            Delete entire row ({totalQty})
          </button>
          <button type="button" className="btn sm ghost" onClick={resetAll} disabled={!doomed.length}>
            Reset
          </button>
        </div>}

        {!exact && <div className="rm-sizes">
          {sizes.map((s) => {
            const k = Math.max(0, Math.min(s.qty, Number(keep[s.size] ?? s.qty)));
            const going = s.qty - k;
            return (
              <div className={`rm-size ${going ? 'cut' : ''}`} key={s.size}>
                <span className="rm-size-label">US {s.size}</span>
                <span className="muted sm">on file {s.qty}</span>
                <label className="rm-qty">
                  <span className="muted xs">Keep</span>
                  <input
                    type="number" min={0} max={s.qty} inputMode="numeric" value={k}
                    onChange={(e) => setKeep((o) => ({ ...o, [s.size]: e.target.value === '' ? '' : Number(e.target.value) }))}
                  />
                </label>
                <span className="rm-going">{going ? `− ${going}` : ''}</span>
              </div>
            );
          })}
        </div>}

        {wholeRow && (
          <p className="rm-whole">
            This removes <b>every</b> pair on this row — {totalQty} of {sku || 'this SKU'} across{' '}
            {sizes.length} size{sizes.length === 1 ? '' : 's'}. The row disappears from Inventory
            and New Inventory.
          </p>
        )}

        {!exact && doomed.length > 0 && (
          <div className="rm-doomed">
            <div className="muted sm">These {doomed.length} pair{doomed.length === 1 ? '' : 's'} will be deleted — newest scanned first:</div>
            <ul>
              {doomed.slice(0, 12).map((u) => (
                <li key={u.vin}>
                  <span className="mono">{u.vin}</span>
                  <span className="muted sm"> · US {u.size || '—'}{(itemSiteLabel(u) || u.location_code) ? ` · ${itemSiteLabel(u) || u.location_code}` : ''}{u.status ? ` · ${statusLabel(u.status)}` : ''}</span>
                </li>
              ))}
              {doomed.length > 12 && <li className="muted sm">…and {doomed.length - 12} more</li>}
            </ul>
          </div>
        )}

        {blockedNow.length > 0 && (
          <p className="rm-warn">{blockedNow.length} of these are already sold or shipped — the server will refuse those and remove the rest.</p>
        )}

        <label className="rm-reason">
          <span className="muted xs">Reason (optional — kept with the deleted record)</span>
          <input type="text" value={reason} maxLength={200} placeholder="Miscount, damaged, returned to supplier…"
            onChange={(e) => setReason(e.target.value)} />
        </label>

        {error && <p className="rm-error">{error}</p>}

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn danger" onClick={submit} disabled={!doomed.length || busy}>
            {busy ? 'Removing…'
              : wholeRow ? `Delete entire row (${totalQty})`
              : `Remove ${doomed.length || ''} pair${doomed.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Preferences — saved automatically (localStorage) as the user toggles.
export function PreferencesModal({ prefs, onCameraZoom, onRawVins, onSoftKeypad, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal prefs"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="modal-title">Preferences</h3>

        <div className="pref-row">
          <div className="pref-text">
            <div className="pref-label">Camera zoom</div>
            <div className="pref-help">Zoom in so you can scan from farther away.</div>
          </div>
          <div className="zoom-toggle" role="group" aria-label="Camera zoom">
            {[1, 2].map((z) => (
              <button
                key={z}
                type="button"
                className={`btn sm ${prefs.cameraZoom === z ? 'primary' : 'ghost'}`}
                aria-pressed={prefs.cameraZoom === z}
                onClick={() => onCameraZoom(z)}
              >
                {z}×
              </button>
            ))}
          </div>
        </div>

        {onRawVins && (
          <div className="pref-row">
            <div className="pref-text">
              <div className="pref-label">Raw 1ID stickers</div>
              <div className="pref-help">
                Don’t print a label per shoe. Scan the shoe, then scan a pre-printed 1ID
                sticker onto it — works with no printer and no Wi-Fi.
              </div>
            </div>
            <div className="zoom-toggle" role="group" aria-label="Raw 1ID stickers">
              {[['Off', false], ['On', true]].map(([label, v]) => (
                <button
                  key={label}
                  type="button"
                  className={`btn sm ${!!prefs.rawVins === v ? 'primary' : 'ghost'}`}
                  aria-pressed={!!prefs.rawVins === v}
                  onClick={() => onRawVins(v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {onSoftKeypad && (
          <div className="pref-row">
            <div className="pref-text">
              <div className="pref-label">On-screen keypad</div>
              <div className="pref-help">
                The ⌨ button on every screen. For when a Bluetooth scanner is paired and the
                phone hides its own keyboard — tap a field, then type on this one.
              </div>
            </div>
            <div className="zoom-toggle" role="group" aria-label="On-screen keypad">
              {[['Off', false], ['On', true]].map(([label, v]) => (
                <button
                  key={label}
                  type="button"
                  className={`btn sm ${(prefs.softKeypad !== false) === v ? 'primary' : 'ghost'}`}
                  aria-pressed={(prefs.softKeypad !== false) === v}
                  onClick={() => onSoftKeypad(v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

// Rescale reported-vs-actual comparison table (size columns + totals).
export function RescaleCompare({ reported, actual }) {
  const sizes = [...new Set([...(reported || []).map((s) => String(s.size)), ...(actual || []).map((s) => String(s.size))])]
    .sort((a, b) => compareSizes(a, b));
  // A size written on two rows counts ONCE, as the sum: the cell must agree with the Total.
  const bySize = (arr) => arr.reduce((o, s) => { const k = String(s.size); o[k] = (Number(o[k]) || 0) + (Number(s.qty) || 0); return o; }, {});
  const rep = bySize(reported || []);
  const act = actual ? bySize(actual) : null;
  return (
    <table className="rcmp">
      <tbody>
        <tr className="rcmp-head"><td>Size →</td><>{sizes.map((s) => <td key={s}>{s}</td>)}</><td>Total</td></tr>
        <tr><td className="rcmp-lbl">Reported</td>{sizes.map((s) => <td key={s}>{rep[s] ?? '·'}</td>)}<td><b>{sumQty(reported)}</b></td></tr>
        <tr><td className="rcmp-lbl">Actual</td>{sizes.map((s) => {
          if (!act) return <td key={s} className="muted">—</td>;
          const a = act[s] ?? 0; const r = rep[s] ?? 0;
          return <td key={s} className={a !== r ? 'rcmp-diff' : 'rcmp-match'}>{a}</td>;
        })}<td>{act ? <b>{sumQty(actual)}</b> : <span className="muted">pending</span>}</td></tr>
      </tbody>
    </table>
  );
}

// One page's worth of rows, and where you are in the whole list.
//
// It says "26–50 of 466", not just "page 2 of 19": the number people check against is
// how many rows there ARE, and a page number alone never answers that. Rendered only
// when there is more than one page — a pager under a list of six is furniture.
//
// `label` names what is being counted ("batches", "open", "matches"), because a page can
// hold more than one list and "1–25 of 88" alone doesn't say of what.
export function Pager({ page, pageSize, total, onPage, label = 'rows' }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <div className="batch-pager">
      <button className="btn ghost sm" disabled={page <= 1} onClick={() => onPage(page - 1)}
        aria-label={`Previous page of ${label}`}>← Prev</button>
      <span className="muted sm batch-pager-at">{first}–{last} of {total} {label}</span>
      <button className="btn ghost sm" disabled={page >= pages} onClick={() => onPage(page + 1)}
        aria-label={`Next page of ${label}`}>Next →</button>
    </div>
  );
}

// WHERE A PAIR CAME FROM — batch, parcel, and whether that shipment was received
// against a purchase order (2026-08-28).
//
// The three identifiers people chase a pair by, in the order they are asked for, and a
// PLAIN answer to "was this against a PO or not" rather than leaving a blank to be read
// as either. Rendered on the pair's detail (warehouse + PH `/ph/inventory`, same
// component) and beside the PH grid's History.
export function Provenance({ p, compact = false }) {
  if (!p) return null;
  const po = p.against_po ? (
    <>
      <b>{p.po_code}</b>
      {p.po_label_number != null ? <span className="muted"> · label {p.po_label_number}</span> : null}
      {p.po_status ? <span className="muted"> · {p.po_status}</span> : null}
    </>
  ) : (
    // Said outright. A blank PO field reads as "not loaded" just as easily as "none",
    // and this is the question the page exists to answer.
    <span className="prov-none">Not received against a purchase order</span>
  );
  return (
    <dl className={`prov ${compact ? 'prov-compact' : ''}`}>
      <div><dt>Purchase order</dt><dd>{po}</dd></div>
      <div><dt>Batch</dt><dd>{p.batch_code || <span className="muted">—</span>}
        {p.box_number != null ? <span className="muted"> · box {p.box_number}</span> : null}</dd></div>
      <div><dt>Tracking</dt><dd>
        {p.tracking
          ? <span className="prov-track">{p.tracking}</span>
          : p.no_tracking
            ? <span className="muted">stated as having none</span>
            : <span className="muted">—</span>}
      </dd></div>
      {/* HOW it came to be on that order, when we know. Older links predate this being
          recorded, and saying "received against it" for one that was attached later would
          be inventing the answer someone came here to check. */}
      {p.against_po && (
        <div><dt>Linked</dt><dd>
          {p.link_source === 'receiving' ? 'received straight against this order'
            : p.link_source === 'linked' ? <>attached to the order afterwards{p.linked_by ? ` by ${p.linked_by}` : ''}{p.linked_at ? ` · ${estDate(p.linked_at)}` : ''}</>
              : <span className="muted">not recorded — this link predates the app tracking how</span>}
        </dd></div>
      )}
    </dl>
  );
}
