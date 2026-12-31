// Recount (/recount, docs/context/recount.md) — the full warehouse count.
//
// On the floor (owner, 2026-12-15 — the warehouse said scanning the shelf does not help them):
//   1. pick WHERE you are counting ("Counting at"), once;
//   2. scan the STICKER on a pair — always the sticker first. The card shows the shoe and the
//      size it belongs to, and the counter MUST tap "Same shoe, same size — count it" or
//      "Different shoe or size" (the check is by eye, and mandatory; nothing is counted before);
//   3. a blank sticker with no shoe (old stock) → the screen asks for the BOX barcode (UPC),
//      and the pair is made on that sticker and counted.
// There is no shelf scan and no "save". Since 2026-12-19 the order is BOX BARCODE, THEN STICKER
// (as on Rescale Stock): the system compares the two, a match is counted with no tap.
// "Different shoe or size": the old sticker comes off, a new 1ID sticker goes on (owner,
// 2026-11-30).
//
// THE SERVER OWNS THE COUNT (api/recount/scan.js). Every pair is counted the moment it is
// answered, so a refresh, a dead battery or a closed tab loses nothing — the location is kept
// in the URL and the tallies are read back from the database. A scanned sticker WAITS ON THE
// SERVER for its answer: the scan hands back a token, every later call about that pair
// presents it, the location recorded is the one the sticker was scanned at, and after a
// refresh the server gives the waiting card back.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useLive, useInboundSites } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isAdminRole } from '../lib/constants.js';
import { isUpcCode, isLocationCode, isRollVin, isVinCode, compareSizes } from '../lib/codes.js';
import { cleanInboundSite, inboundSiteLabel, siteColour, setInboundSites } from '../lib/inboundSites.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { downloadCSV } from '../lib/csv.js';
import { PH_DATETIME, estTime, estToday } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { NEW_STICKER_REASONS, scanLine, toCsv, closeCheck } from '../lib/recount.js';
import { RECOUNT_HELP, recountHelpFor, recountHelpKey, refusalHelpKey, recountTour } from '../lib/recountHelp.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

// What the "new sticker" card says first, by why the pair needs one.
const NEW_HEAD = {
  no_sticker: 'This pair has no sticker.',
  wrong_sticker: 'This pair needs a new sticker.',
  duplicate_sticker: 'This is a second pair with the same sticker number. It needs a new sticker.',
  shipped_on_shelf: 'Our record says this pair was shipped. It needs a new sticker.',
  not_in_system: 'This sticker is not in our system. The pair needs a new sticker.',
  old_stock: 'You scanned a blank sticker. Which shoe is it on?',
  sold_other: 'This pair is not an order. It needs its own new sticker.',
};
const siteName = (key) => inboundSiteLabel(key) || 'Location not recorded';

// The card for a sticker that is waiting for its answer — from the scan itself, or given back
// by the server after a refresh (`p` = what api/_lib/recount-view.js `pendingOut` sends).
// The banner's colour. The four first locations have theirs in styles.css (.rcn-where--<key>);
// one added later takes the next of these, by its place in the list, so two locations side
// by side in the list never share a colour.
// The banner colour of a location: the one palette in src/lib/inboundSites.js (the location
// chip on Inventory uses the same colours).
const ADD_SITE = '__add__';   // the last line of the location list: not a location
const whereColour = (key, list) => ({ '--where': siteColour(key, list) });

// The shoe a box scan (or a typed SKU / tapped size) put on a waiting card, kept for this tab so
// a refresh brings the WHOLE card back, not only its sticker (2026-12-17 QA). Keyed by the
// waiting scan's token, which is never reused.
const shoeKey = (t) => `rcn_shoe_${t}`;
// Saved WITH the sticker it belongs to, and given back only to that sticker's card.
const savedShoe = (t, vin) => { try { const v = JSON.parse(sessionStorage.getItem(shoeKey(t)) || 'null'); return v && v.vin === vin ? (v.shoe || {}) : {}; } catch { return {}; } };
const saveShoe = (t, vin, shoe) => { try { sessionStorage.setItem(shoeKey(t), JSON.stringify({ vin, shoe: shoe || {} })); } catch { /* private mode */ } };
const dropShoe = (t) => { try { sessionStorage.removeItem(shoeKey(t)); } catch { /* private mode */ } };
// The box scanned first, waiting for its sticker (this tab only; a refresh keeps it).
const BOX_KEY = 'rcn_box';
const savedBox = () => { try { const v = JSON.parse(sessionStorage.getItem(BOX_KEY) || 'null'); return v && (v.upc || v.typed) ? v : null; } catch { return null; } };
// "Air Jordan 4 Retro, size 9" - a pair, as part of a sentence.
const pairSay = (x) => [x?.name || x?.sku, x?.size ? `size ${x.size}` : ''].filter(Boolean).join(', ');
const saveBox = (b) => { try { if (b) sessionStorage.setItem(BOX_KEY, JSON.stringify(b)); else sessionStorage.removeItem(BOX_KEY); } catch { /* private mode */ } };
const pairText = (sku, size) => `${sku || '—'}${size ? ` · size ${size}` : ''}`;
// Why a pair is being checked by eye, in a few words (the server's `eyeWhy`).
const EYE_WHY = { no_barcode: 'No barcode was scanned for this pair.', barcode_unknown: 'We could not tell which shoe this barcode belongs to.', typed: 'You typed the style code for this pair. A typed code is not proof, so the pair is checked by eye.' };

function stageFromPending(p) {
  if (!p?.token) return null;
  if (p.state === 'returned_ask') return { kind: 'returned', token: p.token, item: p.item, was: p.was, checked: p.checked };
  if (p.state === 'issue_ask') return { kind: 'issue', token: p.token, item: p.item, checked: p.checked, why: p.eyeWhy || '', canRelease: !!p.canRelease };
  if (p.state === 'swap_ask') return { kind: 'swap', token: p.token, item: p.item, checked: p.checked, why: p.eyeWhy || '' };
  if (p.state === 'sold_other') return { kind: 'soldother', token: p.token, item: p.item, was: p.was, box: p.box || {} };
  if (p.state === 'gs_ask') return { kind: 'gs', token: p.token, item: p.item, gs: p.gs || {} };
  if (p.state === 'conflict') return { kind: 'conflict', token: p.token, item: p.item, variants: p.variants || [] };
  if (p.state === 'vinfix_ask') return { kind: 'vinfix', token: p.token, newVin: p.vin, cands: p.cands || [], box: p.box || {} };
  if (p.state === 'mismatch') return { kind: 'mismatch', token: p.token, item: p.item, box: p.box || {} };
  const shoe = p.item ? { sku: p.item.sku, size: p.item.size, name: p.item.name, upc: p.item.upc, image: p.item.image } : {};
  if (p.state === 'check') return { kind: 'check', token: p.token, item: p.item, why: p.eyeWhy || '', siteLabel: p.siteLabel || '' };
  if (p.state === 'already') return { kind: 'already', token: p.token, item: p.item, counted: p.counted, box: p.box || null };
  if (p.state === 'blank') return { kind: 'new', reason: 'old_stock', token: p.token, newVin: p.vin, shoe: { ...(p.box?.sku ? { sku: p.box.sku, size: p.box.size || '', name: p.box.name, image: p.box.image, upc: p.box.upc } : (p.box?.upc ? { upc: p.box.upc } : {})), ...savedShoe(p.token, p.vin) } };
  const boxShoe = p.box?.sku ? { sku: p.box.sku, size: p.box.size || '', name: p.box.name, image: p.box.image, upc: p.box.upc } : (p.box?.upc ? { upc: p.box.upc } : {});
  if (p.state === 'shipped') return { kind: 'new', reason: 'shipped_on_shelf', token: p.token, oldVin: p.vin, shoe: { ...shoe, ...boxShoe, ...savedShoe(p.token, p.vin) } };
  if (p.state === 'gone') return { kind: 'new', reason: 'not_in_system', token: p.token, oldVin: p.vin, shoe: { ...boxShoe, ...savedShoe(p.token, p.vin) } };
  return null;
}
const money = (n) => `$${Math.round(Number(n || 0)).toLocaleString('en-US')}`;   // whole dollars: these are totals
const when = (v) => (v ? `${PH_DATETIME.format(new Date(v))} EST` : '—');

// The title of a card: a full-width coloured bar with a sign, in big letters. `tone`:
// stop (red: something is wrong, choose) · warn (amber: look before you go on) · info (blue).
const BAR_SIGN = { stop: '⛔', warn: '⚠️', info: 'ℹ️' };
function Bar({ tone = 'info', children, sub }) {
  return (
    <div className={`rcn-bar rcn-bar--${tone}`} role="alert">
      <span className="rcn-bar-sign" aria-hidden="true">{BAR_SIGN[tone]}</span>
      <span className="rcn-bar-text"><b>{children}</b>{sub ? <small>{sub}</small> : null}</span>
    </div>
  );
}

// THE MESSAGE (owner, 2026-12-22): it floats at the top of the screen, over everything, so it is
// seen wherever the page is scrolled. Green goes away by itself after 6 s; a warning or an error
// stays until it is tapped away or the next message replaces it. `at` restarts the timer.
const TOAST_SIGN = { ok: '✓', warn: '⚠️', err: '⛔' };
function Toast({ kind = 'ok', text, at, onClose, testid }) {
  useEffect(() => {
    if (!text || kind !== 'ok') return undefined;
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [text, kind, at]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!text) return null;
  return (
    <div className="rcn-toast" data-testid={testid}>
      <div className={`rcn-flash rcn-flash--${kind}`} role={kind === 'ok' ? 'status' : 'alert'} aria-live="assertive">
        <span className="rcn-toast-sign" aria-hidden="true">{TOAST_SIGN[kind]}</span>
        <span className="rcn-toast-text">{text}</span>
        <button type="button" className="rcn-toast-x" aria-label="Close this message" onClick={onClose}>✕</button>
      </div>
    </div>
  );
}

// THE "?" (owner, 2026-12-22): a GUIDED TOUR of what the screen shows right now. One part of the
// screen is lit (a "spotlight"), the rest is dimmed, and a small card says what that part is and
// what to do there - Back / Next, "2 of 5". The steps come from src/lib/recountHelp.js
// (`recountTour(helpKey)`); a step whose element is not on the screen is skipped. "Every
// situation" opens the full list. The button is blue / amber / red with the situation.
// `help` = the texts of THIS reader (`recountHelpFor(admin)`): "Every situation" lists every key of it.
function HelpGuide({ help = RECOUNT_HELP, helpKey, closeSignal = 0, onOpenChange, onScanWhileOpen }) {
  const [open, setOpenState] = useState(false);   // the tour
  const setOpen = (on) => { setOpenState(on); onOpenChange?.(on); };
  // The screen changed under the guide (a card was answered, expired, a live update, another
  // tab), or a scan came in: the guide closes. It is never left explaining a screen that is gone.
  useEffect(() => { if (open) setOpen(false); }, [helpKey, closeSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  // KEYS WHILE THE GUIDE IS OPEN. A scan gun is a keyboard: it types the code and presses Enter
  // into whatever has the focus. So no control of the guide takes the focus (the card itself
  // does), and every typed character or Enter is caught HERE, before anything else: the guide
  // closes and the counter is told the scan was not taken. Never swallowed in silence (Codex QA).
  const cardRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1 || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onScanWhileOpen?.(false); if (e.key === 'Enter') onScanWhileOpen?.(true); }
    };
    window.addEventListener('keydown', onKey, true);
    setTimeout(() => cardRef.current?.focus({ preventScroll: true }), 60);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [list, setList] = useState(false);        // "every situation"
  const [other, setOther] = useState('');
  const [n, setN] = useState(0);
  const [rect, setRect] = useState(null);
  const h = help[helpKey] || help.ready;
  const find = (sel) => { try { return [...document.querySelectorAll(sel)].find((el) => el.offsetParent !== null || el.getClientRects().length) || null; } catch { return null; } };
  // Only the steps whose part is on the screen now (worked out when the tour opens).
  const [steps, setSteps] = useState([]);
  const start = () => {
    const all = recountTour(helpKey); const here = all.filter((st) => find(st.sel));
    setSteps(here.length ? here : [{ sel: null, hl: '', title: h.title, points: [h.why, ...h.steps] }]);
    setN(0); setList(false); setOther(''); setOpen(true);
  };
  const step = steps[n] || null;
  useEffect(() => {
    if (!open || !step) return undefined;
    const el = step.sel ? find(step.sel) : null;
    if (!el) { setRect(null); return undefined; }
    // A part taller than half the screen goes to the top, so the card (at the bottom) does not sit on it.
    const tall = el.getBoundingClientRect().height > window.innerHeight * 0.5;
    try { el.scrollIntoView({ block: tall ? 'start' : 'center', behavior: 'auto' }); } catch { /* old browser */ }
    const place = () => { const r = el.getBoundingClientRect(); setRect({ x: r.left, y: r.top, w: r.width, h: r.height }); };
    place();
    const t = setTimeout(place, 250);
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    return () => { clearTimeout(t); window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open, n, step?.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  // The card sits away from the lit part: at the top when that part is in the lower half.
  const atTop = !!rect && rect.y + rect.h / 2 > (typeof window !== 'undefined' ? window.innerHeight : 800) * 0.5;
  const Block = ({ k }) => { const x = help[k]; return (
    <div className={`rcn-help-block rcn-help-block--${x.tone}`} data-help={k}>
      <div className="rcn-help-title">{x.title}</div>
      <div className="rcn-help-lab">Why</div><p>{x.why}</p>
      <div className="rcn-help-lab">What to do</div>
      <ol>{x.steps.map((t) => <li key={t}>{t}</li>)}</ol>
      {x.tip && <p className="rcn-help-tip">{x.tip}</p>}
    </div>
  ); };
  const last = n >= steps.length - 1;
  return (
    <>
      <button type="button" className={`rcn-help-fab rcn-help-fab--${h.tone}`} aria-label="Guide for this screen" data-testid="rcn-help" data-help={helpKey} onClick={start}>?</button>
      {open && !list && step && (
        <div className="rcn-tour" data-testid="rcn-tour">
          <div className="rcn-tour-catch" onClick={() => setOpen(false)} />
          {rect && <div className="rcn-tour-spot" data-testid="rcn-tour-spot" style={{ left: rect.x - 6, top: rect.y - 6, width: rect.w + 12, height: rect.h + 12 }} />}
          {!rect && <div className="rcn-tour-dim" />}
          <div ref={cardRef} tabIndex={-1} className={`rcn-tour-card${atTop ? ' at-top' : ''}`} role="dialog" aria-modal="true" aria-label="Guide">
            <div className="rcn-tour-head">
              <span className={`rcn-tour-ico rcn-tour-ico--${h.tone}`} aria-hidden="true">?</span>
              <span className="rcn-tour-titles"><b data-testid="rcn-tour-title">{step.title}</b><small>Recount · {n + 1} of {steps.length}</small></span>
              <button type="button" className="rcn-tour-x" aria-label="Close the guide" data-testid="rcn-help-close" onClick={() => setOpen(false)}>✕</button>
            </div>
            <div className="rcn-tour-bar" aria-hidden="true">{steps.map((_, i) => <span key={i} className={i <= n ? 'on' : ''} />)}</div>
            {step.hl && <div className="rcn-tour-hl" data-testid="rcn-tour-hl">Highlighted: {step.hl}</div>}
            <ol className="rcn-tour-points">{step.points.map((t) => <li key={t}>{t}</li>)}</ol>
            <div className="rcn-tour-foot">
              <button type="button" className="rcn-tour-back" disabled={n === 0} onClick={() => setN(n - 1)}>‹ Back</button>
              <button type="button" className="rcn-tour-all" data-testid="rcn-tour-all" onClick={() => setList(true)}>Every situation</button>
               <button type="button" className="rcn-tour-next" data-testid="rcn-tour-next" onClick={() => (last ? setOpen(false) : setN(n + 1))}>{last ? 'Done' : 'Next ›'}</button>
            </div>
          </div>
        </div>
      )}
      {open && list && (
        <div className="rcn-help-back" onClick={() => setOpen(false)}>
          <div className="rcn-help-sheet" role="dialog" aria-modal="true" aria-label="Every situation" onClick={(e) => e.stopPropagation()}>
            <div className="rcn-help-head"><span>Every situation</span>
              <button type="button" className="rcn-toast-x" aria-label="Close" onClick={() => setOpen(false)}>✕</button></div>
            <ul className="rcn-help-list">
              {Object.keys(help).map((k) => (
                <li key={k}>
                  <button type="button" className="rcn-help-row" aria-expanded={other === k} onClick={() => setOther(other === k ? '' : k)}>{help[k].title}<span aria-hidden="true">{other === k ? '−' : '+'}</span></button>
                  {other === k && <Block k={k} />}
                </li>
              ))}
            </ul>
            <button type="button" className="btn primary" style={{ width: '100%', minHeight: 52 }} onClick={() => setList(false)}>‹ Back to the guide</button>
          </div>
        </div>
      )}
    </>
  );
}

function Shoe({ shoe, vin }) {
  return (
    <div className="rcn-shoe">
      {shoe.image ? <img className="rcn-img" src={shoe.image} alt="" /> : <div className="rcn-img rcn-img--none" aria-hidden="true">👟</div>}
      <div className="rcn-shoe-text">
        <div className="rcn-name">{shoe.name || shoe.sku || 'Shoe not known yet'}</div>
        <div className="rcn-sku">{shoe.sku || '—'}</div>
        {vin && <div className="rcn-vin">{vin}</div>}
      </div>
      <div className="rcn-size" aria-label={`Size ${shoe.size || 'not known'}`}>
        <span className="rcn-size-lbl">Size</span>
        <span className="rcn-size-num">{shoe.size || '?'}</span>
      </div>
    </div>
  );
}

// The size, by tapping — never a text field: a scanner gun types into whatever has focus, and
// the very next thing scanned here is the new sticker. The catalogue's own sizes when it gave
// them, else the US chart (men's bare, W / Y / C as printed on the box).
const SUFFIXES = [['', 'Men’s'], ['W', 'Women’s (W)'], ['Y', 'Youth (Y)'], ['C', 'Child (C)']];
function chartSizes(suffix) {
  const [lo, hi] = suffix === 'Y' ? [1, 7] : suffix === 'C' ? [1, 13.5] : suffix === 'W' ? [4, 13] : [3.5, 16];
  const out = [];
  for (let n = lo; n <= hi; n += 0.5) out.push(`${n}${suffix}`);
  return out;
}
function SizePicker({ shoe, suffix, onSuffix, onPick, onOpen }) {
  // A size the box barcode gave is shown, not the whole chart: the next thing on the card is
  // what to do, and it should not sit below forty buttons. "Change size" opens the chart.
  const [changing, setChanging] = useState(false);
  const own = shoe.sizes?.length ? shoe.sizes : null;
  const sizes = own || chartSizes(suffix);
  if (shoe.size && !changing) {
    return (
      <div className="rcn-sizes rcn-sizes--set">
        <span className="muted sm">Size on the box: <b>{shoe.size}</b>. Wrong?</span>
        <button type="button" className="btn ghost" onClick={() => { setChanging(true); onOpen?.(); }}>Change size</button>
      </div>
    );
  }
  return (
    <div className="rcn-sizes" role="group" aria-label="Size on the box">
      <div className="muted sm">Tap the size printed on the box</div>
      {!own && (
        <div className="rcn-suffix">
          {SUFFIXES.map(([k, label]) => <button key={k || 'm'} type="button" className={`rcn-chip ${suffix === k ? 'on' : ''}`} onClick={() => onSuffix(k)}>{label}</button>)}
        </div>
      )}
      <div className="rcn-size-grid">
        {sizes.map((z) => <button key={z} type="button" className={`rcn-chip ${shoe.size === z ? 'on' : ''}`} onClick={() => { setChanging(false); onPick(z); }}>{z}</button>)}
      </div>
    </div>
  );
}

export function Recount({ user, navBack, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const [tab, setTab] = useQueryParam('tab', 'count');
  const siteList = useInboundSites();   // the saved locations; re-renders when one is added
  const [siteParam, setSiteParam] = useQueryParam('site');
  const site = cleanInboundSite(siteParam) || '';   // where the counter is; nothing is scanned without it
  const [data, setData] = useState(null);          // { recount, progress }
  const [loadErr, setLoadErr] = useState('');
  const [stage, setStage] = useState(null);        // the pair in hand (see handleScan)
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);        // { kind: 'ok' | 'warn' | 'err', text }
  const [fixRefused, setFixRefused] = useState('');   // why the admin's last size or shoe correction was refused (a whole sentence): shown when its card is gone (count closed meanwhile)
  const [changing, setChanging] = useState(false); // the location dropdown is open (it hides behind the banner otherwise)
  // "Add a new location": a counter standing somewhere that is not in the list saves it here
  // (the same saved list as Receiving's "Inbounding from") and counts at it at once.
  const [addingSite, setAddingSite] = useState(false);
  const [newSite, setNewSite] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);
  const [siteError, setSiteError] = useState('');
  // "Wrong size?" on one of my counted pairs: the size on the box label, typed. { id, vin, size, busy, error }
  const [sizeFix, setSizeFix] = useState(null);
  // "Wrong shoe?" on one of my counted pairs: the style code of the shoe in the box, typed, then
  // looked up and shown before it is saved. { id, vin, from (the code on the line), sku, found: { sku, name, image } | null, busy, error }
  const [shoeFix, setShoeFix] = useState(null);
  const restored = useRef(false);                  // the waiting card is given back once, on the first read
  const [showCam, setShowCam] = useState(false);
  const [typing, setTyping] = useState(false);
  const [scanSeq, setScanSeq] = useState(0);
  const [prefs, setPrefs] = useState(loadPrefs);
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const queue = useRef(Promise.resolve());
  const codeRef = useRef('');   // the code being worked right now
  const stageRef = useRef(null); stageRef.current = stage;
  const siteRef = useRef(''); siteRef.current = site;

  const recount = data?.recount || null;
  const progress = data?.progress || null;
  const open = recount?.status === 'open';
  // The refusal belongs to the moment it happened: leaving the Progress tab drops it, and so does
  // a count that is open (when it is reported the count on screen is still the open one - the
  // deps do not change - and the re-read that finds it closed runs this with open = false).
  useEffect(() => { if (open || tab !== 'progress') setFixRefused(''); }, [open, tab, recount?.id]);

  async function load() {
    try {
      const d = await api.recount();
      setData(d); setLoadErr('');
      // A refresh (or a dead phone picked up again) resumes the pair that was waiting for its
      // answer — at the location it was scanned at. Once: later reads are only for the numbers.
      if (!restored.current) {
        restored.current = true;
        const st = stageFromPending(d.pending);
        if (st && !stageRef.current) { setSiteParam(d.pending.site); setStage(st); }
      }
    } catch (e) { if (e.unauthorized) return onSignOut(); setLoadErr(e.message); }
  }
  // The floor writes a scan every second or two; the numbers here catch up every few seconds.
  useLive(['recounts', 'recount_scans'], load, { minGap: 4000 });

  // Keep the field hot for a scanner gun (never while the camera is open — iOS keyboard trap).
  useEffect(() => {
    if (showCam || addingSite || sizeFix || shoeFix || tab !== 'count') return undefined;   // never take the focus from a name or a size being typed
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [showCam, addingSite, !!sizeFix, !!shoeFix, scanSeq, site, stage, tab, open]);

  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      // The device Back button re-pushes the page without its query: put ?site= back.
      const keep = () => setTimeout(() => setSiteParam(siteRef.current || ''), 0);
      if (showCam) { setShowCam(false); keep(); return true; }
      if (stageRef.current) { dropStage(); keep(); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  const shoeTokenRef = useRef(null);
  useEffect(() => {
    const keepIt = stage?.kind === 'new' && stage.token && stage.reason !== 'wrong_sticker';
    // The card is over (added, cancelled, replaced): what was saved for it goes too.
    if (shoeTokenRef.current && shoeTokenRef.current !== (keepIt ? stage.token : null)) dropShoe(shoeTokenRef.current);
    shoeTokenRef.current = keepIt ? stage.token : null;
    if (keepIt) saveShoe(stage.token, stage.newVin || stage.oldVin, stage.shoe);
  }, [stage]);
  // Which refusal the message on screen is about - the "?" guide explains that one.
  // (The "?" guide explains the refusal whose message is on screen: `flash.help`. It is part of
  // the message itself, so it can never outlive it or belong to an older one - Codex QA.)
  const tourOpenRef = useRef(false);
  // A scan (or any typing) while the guide is open: the guide closes, and the counter is told.
  // A gun sends its code one character at a time: the first one closes the guide, the REST of
  // that same code (and its Enter) would land in the scan field a moment later as a cut-off
  // code. So for a short moment after, whatever is submitted is dropped too.
  // The drop ENDS WITH THAT CODE: at its Enter (caught by the guide, or arriving in the scan
  // field), so the re-scan the warning asks for is always taken. 1.5 s is only the fallback for
  // a code that never sends an Enter.
  const guideShutRef = useRef(0);
  const scanWhileGuide = (ended = false) => {
    if (ended) { guideShutRef.current = 0; return; }             // the swallowed code's Enter: over
    if (Date.now() < guideShutRef.current) return;                // more characters of the same code
    guideShutRef.current = Date.now() + 1500;
    setTourClose((x) => x + 1); say('warn', 'The guide is closed. That scan was NOT taken — scan it again.');
  };
  const [tourClose, setTourClose] = useState(0);   // bump = close the guide
  function say(kind, text, help = '') {
    // A scan that was REFUSED did nothing, so the same code may be scanned again at once
    // (a sticker before the location is picked, then the same sticker again).
    if (kind === 'err' && codeRef.current) delete recentRef.current[codeRef.current];
    setFlash({ kind, text, at: Date.now(), help: kind === 'ok' ? '' : help });
    if (prefs.scanSound !== false) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [30, 40, 30]); } catch { /* unsupported */ }
  }
  const fail = (e) => {
    if (e.unauthorized) { onSignOut(); return; }
    // The server holds another sticker of ours that is still waiting: show THAT card again.
    const waiting = stageFromPending(e.data?.pending);
    if (waiting) { setSiteParam(e.data.pending.site); setStage(waiting); }
    else if (e.data?.stale || e.data?.noCount) setStage(null);   // the waiting scan is over: start from the sticker
    say('err', e.message);
    if (e.data?.noCount) load();
  };

  // Close the card for the pair in hand WITHOUT an answer. A sticker that was shown and not
  // answered is not counted — and the server writes that down (Progress → scans not counted).
  function dropStage() {
    const st = stageRef.current;
    setStage(null); setFlash(null);
    if (st?.token) api.recountScan('skip', { token: st.token }).catch(() => {});
  }
  const ANSWER_FIRST = 'Finish this pair first: tap one of the buttons on its card.';
  const BOX_FIRST = 'Scan the barcode on the box first. Then scan the sticker. Nothing was counted. If the box has no barcode, tap “No barcode” and check the pair by eye.';
  // THE BOX SCANNED FIRST (owner + Alex, 2026-12-18): held here until its sticker is scanned.
  // `noBoxNext` = the counter said this pair has no barcode to scan: the next sticker is checked by eye. One pair only.
  const [heldBox, setHeldBoxState] = useState(savedBox);
  // Written only by setHeldBox, never re-copied from state on render: a render between the
  // box's answer and the next scan must not hand the sticker scan an old value.
  const heldRef = useRef(heldBox);
  const setHeldBox = (b) => { heldRef.current = b; saveBox(b); setHeldBoxState(b); };
  const [noBoxNext, setNoBoxNextState] = useState(false);
  const noBoxRef = useRef(false);
  const setNoBoxNext = (v) => { noBoxRef.current = v; setNoBoxNextState(v); };
  // "No box" (one pair): the pair in hand has no box. The barcode is on the tongue label; the
  // sticker goes on the left shoe. Counted as a no-box pair. Switches itself off after one pair.
  const [noBoxPair, setNoBoxPairState] = useState(false);
  const nbRef = useRef(false);
  const setNoBoxPair = (v) => { nbRef.current = v; setNoBoxPairState(v); };

  // What THIS person has counted at a location in this count (server numbers).
  const myPairsAt = (key) => (progress?.my_sites || []).find((x) => x.site === key)?.pairs || 0;
  function pickSite(key) {
    if (stageRef.current) { say('err', 'Finish the pair in your hand first, or tap Cancel.'); return; }
    if (key === ADD_SITE) { setNewSite(''); setSiteError(''); setAddingSite(true); return; }
    const next = cleanInboundSite(key) || '';
    const n = myPairsAt(siteRef.current);
    // A location left on the wrong value files every pair in the wrong place: leaving one you
    // have counted at is a decision, not a slip of the thumb.
    if (next && siteRef.current && next !== siteRef.current && n > 0
      && !window.confirm(`You counted ${n} ${n === 1 ? 'pair' : 'pairs'} at ${siteName(siteRef.current)}. Switch to ${siteName(next)}?`)) {
      setChanging(false); setScanSeq((x) => x + 1);
      return false;
    }
    if (next) { setSiteParam(next); setChanging(false); } else setChanging(true);
    setFlash(null);
    // A <select> keeps the focus after a pick: give it back to the scan field for the gun.
    setScanSeq((x) => x + 1);
    setTimeout(() => inputRef.current?.focus(), 80);
    return !!next;
  }

  async function saveSizeFix() {
    const f = sizeFix;
    if (!f || f.busy) return;
    if (!String(f.size || '').trim()) { setSizeFix({ ...f, error: 'Type the size that is printed on the box label.' }); return; }
    setSizeFix({ ...f, busy: true, error: '' });
    try {
      const r = await api.recountScan('size_fix', { vin: f.vin, size: f.size });
      setSizeFix(null);
      say('ok', `The size of ${r.vin} is corrected: it was ${r.from || 'blank'}, and it is now ${r.to}. The pair stays counted.${r.listed ? ' This pair is listed under the old size, so the listing must be corrected too.' : ''}`);
      load();
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      setSizeFix({ ...f, busy: false, error: e.message || 'The size was not changed. Try again.' });
    }
  }

  // "Wrong shoe?": the typed style code is looked up first, so the counter sees the shoe (name and
  // picture) before anything is saved. A code the catalogue does not know is not saved.
  async function findShoeFix() {
    const f = shoeFix;
    if (!f || f.busy) return;
    const sku = String(f.sku || '').trim().toUpperCase();
    if (!sku) { setShoeFix({ ...f, error: 'Type the style code of the shoe that is in the box.' }); return; }
    setShoeFix({ ...f, busy: true, error: '', found: null });
    try {
      const p = (await api.searchSku(sku)).product;
      if (!p?.name) { setShoeFix({ ...f, busy: false, found: null, error: `We do not know the style code “${sku}”. Check the spelling. If it is right, tell an admin. Nothing was changed.` }); return; }
      setShoeFix({ ...f, busy: false, error: '', found: { sku: p.sku || sku, name: p.name, image: p.image || '', gender: p.gender || '', colorway: p.colorway || '' } });
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      setShoeFix({ ...f, busy: false, found: null, error: e.status === 404 ? `We do not know the style code “${sku}”. Check the spelling. If it is right, tell an admin. Nothing was changed.` : (e.message || 'The shoe could not be looked up. Try again.') });
    }
  }
  async function saveShoeFix() {
    const f = shoeFix;
    if (!f?.found || f.busy) return;
    setShoeFix({ ...f, busy: true, error: '' });
    try {
      const r = await api.recountScan('shoe_fix', { vin: f.vin, sku: f.found.sku, name: f.found.name, image: f.found.image, gender: f.found.gender, colorway: f.found.colorway, from: f.from });
      setShoeFix(null);
      say('ok', `The shoe of ${r.vin} is corrected: it was ${r.from || 'blank'}, and it is now ${r.to} (${r.name}). The pair stays counted, and its size is not changed.${r.listed ? ' This pair was listed under the old style code. It is no longer marked as listed, so it must be listed again.' : ''}`);
      load();
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      // Somebody changed this pair meanwhile: the form was opened on a line that is no longer true.
      // It is closed, and the list is read again, so the next try starts from the record as it is.
      if (e.data?.changed) { setShoeFix(null); say('err', e.message); await load(); return; }
      setShoeFix({ ...f, busy: false, error: e.message || 'The shoe was not changed. Try again.' });
    }
  }

  async function saveNewSite() {
    const label = newSite.replace(/\s+/g, ' ').trim();
    if (siteBusy) return;
    if (label.length < 2) { setSiteError('Type the name of the location (at least 2 letters).'); return; }
    setSiteBusy(true); setSiteError('');
    try {
      const r = await api.addInboundSite(label);
      setInboundSites(r.sites);            // the list has it before it is picked
      setAddingSite(false); setNewSite('');
      const was = r.existed ? 'is already in the list' : 'is saved';
      // pickSite asks before leaving a location you counted at; a "no" keeps the old one.
      if (pickSite(r.site.key)) say('ok', `${r.site.label} ${was}. You are counting there now.`);
      else say('ok', `${r.site.label} ${was}. You are still counting at ${siteName(siteRef.current)}.`);
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      setSiteError(e.message || 'Could not save the location. Try again.');
    } finally { setSiteBusy(false); }
  }

  // The card for the pair in hand opens below the scan field: bring its buttons into view.
  // When it closes, go back up to the answer bar.
  const kind = stage?.kind || '';
  useEffect(() => {
    if (tab !== 'count' && tab !== '') return;
    const el = kind ? document.querySelector('.rcn-pair') : document.querySelector('.rcn-scan');
    try { el?.scrollIntoView({ block: kind ? 'nearest' : 'start', behavior: 'smooth' }); } catch { /* old browser */ }
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const shoeWords = (s) => [s?.name || s?.sku, s?.size ? `size ${s.size}` : ''].filter(Boolean).join(' · ');
  const counted = (text) => { setStage(null); say('ok', text); load(); };

  // ── one scan, whatever it is ──
  async function handleScan(code) {
    const st = stageRef.current;
    // A refusal decided on this screen never reaches the server, so it is written down from here
    // (scan_failures): "it kept refusing" has to be answerable from data.
    const refuse = (reason, text) => { api.scanFailure({ code, reason, detail: text, screen: 'recount' }); say('err', text, refusalHelpKey(reason, text)); };
    if (!siteRef.current) return refuse('recount_no_location', 'Pick where you are counting first.');
    if (/^SBM-/i.test(code) && !isVinCode(code)) return refuse('partial_code', `Only part of the sticker read (“${code}”). Scan it again.`);
    if (/^SBM-R-(?:\d{1,5}|\d{9,})$/i.test(code)) return refuse('partial_code', `The sticker did not read cleanly (“${code}”). Scan it again, by itself.`);
    // A pair is waiting for its answer: it is never counted, and never dropped, by the next scan.
    if (['check', 'mismatch', 'already', 'returned', 'issue', 'conflict', 'vinfix', 'gs', 'swap', 'soldother'].includes(st?.kind)) return refuse('recount_answer_first', ANSWER_FIRST);

    if (isVinCode(code)) {
      if (st?.kind === 'new' && st.reason === 'old_stock') return refuse('recount_finish_card', st.shoe.sku && st.shoe.size
        ? `Tap “This is the pair” to add and count the pair with sticker ${st.newVin}. Or tap Cancel, and the pair is not counted.`
        : `Scan the barcode on the box for sticker ${st.newVin} first. Or tap Cancel, and the pair is not counted.`);
      if (st?.kind === 'new') {
        if (!isRollVin(code)) return refuse('recount_finish_card', 'That sticker is already used. Scan a fresh sticker from the roll (SBM-R-…).');
        if (!st.shoe.sku || !st.shoe.size) return refuse('recount_finish_card', 'Scan the barcode on the box first, so that we know the shoe. The pair is not counted until you scan its new sticker.');
        return addPair(code, st);
      }
      // The sticker decides - once the box is known, or the counter said there is no barcode.
      if (heldRef.current?.typed) {
        const t = heldRef.current.box || {};
        if (!t.size) return refuse('recount_finish_card', 'Tap the size that is printed on the box label first. Then scan the sticker. The pair is not counted until you check the card.');
        return lookupSticker(code, { typed: { sku: t.sku, size: t.size, name: t.name, image: t.image } });
      }
      if (heldRef.current) return lookupSticker(code, { upc: heldRef.current.upc });
      if (noBoxRef.current) return lookupSticker(code, { noBox: true });
      return refuse('recount_box_first', BOX_FIRST);
    }

    // A box barcode: the FIRST scan of a pair (held until its sticker), or the shoe of a pair
    // that is getting a new sticker.
    if (isUpcCode(code)) {
      if (st?.kind === 'new') return readBox(code, st);
      if (heldRef.current) return refuse('recount_refused', 'You already scanned a box. Scan the sticker that is on it. Or tap “Skip this box”, and that pair is not counted.');
      return holdBox(code);
    }

    // A rack label is not used in this count; say so instead of treating it as a typed SKU.
    // (Locations are picked at the top of the page. A location label is never scanned - owner, 2026-12-22.)
    if (isLocationCode(code)) return refuse('recount_refused', 'That code is not a box barcode and it is not a sticker, so nothing was counted. Scan the barcode on the box.');
    // Anything else is a STYLE CODE typed by hand.
    if (st?.kind === 'new') return typedSku(code, st);
    if (heldRef.current) return refuse('recount_refused', 'You already scanned a box. Scan the sticker that is on it. Or tap “Skip this box”, and that pair is not counted.');
    return typeStyleCode(code);
  }

  // The barcode on a box, scanned first: looked up and HELD. Nothing is saved; the sticker that
  // follows carries it. A barcode nobody knows is held too - the pair is then checked by eye.
  async function holdBox(upc) {
    try {
      const r = await api.recountScan('box', { upc, site: siteRef.current });
      setNoBoxNext(false);
      setHeldBox({ upc, box: r.box || null });
      if (prefs.scanSound !== false) beepOk();
      setFlash(null);
    } catch (e) { fail(e); }
  }

  // A STYLE CODE typed by hand, with no card open (owner, 2026-12-23): the barcode will not scan,
  // the tongue label has none, or the barcode and the style code do not agree. The counter then
  // taps the size, and scans the sticker. A typed code is never proof: the pair is still checked
  // by eye on its card.
  async function typeStyleCode(code) {
    const sku = code.toUpperCase();
    let found = null;
    try { found = (await api.searchSku(sku)).product; } catch (e) { if (e.unauthorized) return onSignOut(); }
    setNoBoxNext(false);
    setHeldBox({ typed: true, upc: '', suffix: '', box: { sku: found?.sku || sku, name: found?.name || '', image: found?.image || '', size: '', sizes: (found?.sizes || []).slice().sort(compareSizes) } });
    say('warn', found ? 'You typed a style code. Tap the size that is printed on the box label. Then scan the sticker. The pair is not counted until you check the card.'
      : `We do not know the style code “${sku}”. Check the spelling. If it is right, tap the size that is printed on the box label. Then scan the sticker. The pair is not counted until you check the card.`);
  }

  // The sticker. With the box known the server decides: a match is counted at once, a blank
  // sticker makes old stock, a mismatch waits for an answer. With no barcode, the counter
  // checks the pair by eye (the card with Same / Different).
  async function lookupSticker(vin, how) {
    try {
      const r = await api.recountScan('vin', { vin, site: siteRef.current, ...how, ...(nbRef.current ? { noBoxPair: true } : {}) });
      setHeldBox(null); setNoBoxNext(false); setNoBoxPair(false);
      if (r.state === 'not_a_pair') return say('err', 'This sticker is on an empty shoe box, not on a pair of shoes. It is not counted. Set it aside and scan the next pair.', 'not_a_pair');
      if (r.state === 'counted') {
        const who = pairSay(r.item);
        if (r.corrected) return counted(`This pair is counted: ${who}. Its sticker number was saved wrong in our system (${r.corrected.from}). The system corrected it to ${r.vin} by itself. You do not need to change the sticker.`);
        if (r.boxSwap) return counted(`This pair is counted: ${who}. We already had it as a box-swap pair with no sticker. It is now recorded under sticker ${r.vin}. It is still waiting for its box, so it is NOT for listing yet. Put the sticker on the LEFT shoe. Do not peel the backing.`);
        return counted(`This pair is counted: ${who}. It keeps its sticker.${r.note ? ` ${r.note}` : ''}${r.item?.noBox && !r.note ? ' It has no box, so take it to the No Box area.' : ''}${r.counted?.wasMissing ? ' It was marked Probably Sold, and it is back in stock now.' : ''}`);
      }
      if (r.state === 'added') return counted(`This pair had no sticker, so it was added to our system and counted: ${pairSay(r.shoe)}. It is now recorded under sticker ${r.vin}.${r.note ? ` ${r.note}` : ''}`);
      setStage(stageFromPending(r));
      const WAS = r.was === 'sold' ? 'sold' : 'shipped';
      if (r.state === 'mismatch') return say('err', 'Stop. The box and the sticker do not match. Look at the card and choose what to do.');
      if (r.state === 'check') { if (prefs.scanSound !== false) beepOk(); setFlash(null); return; }
      if (r.state === 'already') return say('warn', 'This sticker was already counted. Nothing was counted now. Look at the card.');
      if (r.state === 'returned_ask') return say('warn', `Our record says this pair was ${WAS}, but it is in your hand. It is not counted yet. Look at the card and choose.`);
      if (r.state === 'sold_other') return say('err', `Stop. Our record says this sticker belongs to a pair that was ${WAS}, and the box in your hand is a different shoe. Look at the card and choose.`);
      if (r.state === 'issue_ask') return say('warn', 'This pair is held for an issue. It is not counted yet. Look at the card and choose.');
      if (r.state === 'swap_ask') return say('warn', 'Our record says this pair is waiting for a box swap. It is not counted yet. Look at the card and choose.');
      if (r.state === 'gs_ask') return say('warn', 'The box is a kids’ (GS) shoe, and our record lists this pair as men’s. It is not counted yet. Look at the card and choose.');
      if (r.state === 'conflict') return say('warn', 'This barcode is saved as different shoes in our system. The pair is not counted yet. Look at the card and choose.');
      if (r.state === 'vinfix_ask') return say('warn', 'We may already have this pair under a sticker number that was saved wrong. The pair is not counted yet. Look at the card and choose.');
      const known = !!(r.box?.sku && r.box?.size);
      if (r.state === 'blank') return say('warn', known ? 'You scanned a blank sticker. Look at the card: is this the pair in your hand?'
          : 'You scanned a blank sticker, and we do not know which shoe it is on. The pair is not counted yet. Scan the barcode on the box, or type the style code.');
      // No pair wears it, and it is not a blank one: numbers are never reused.
      say('warn', `${r.sticker === 'void' ? 'This sticker was cancelled.' : 'This sticker is NOT in our system.'} The pair is not counted yet. It needs a new sticker. ${known ? 'Put a new sticker from the roll on the box, then scan the new sticker.' : 'Scan the barcode on the box first. Then put a new sticker from the roll on the box and scan it.'}`);
    } catch (e) {
      // The box stays held unless the server took the scan: a refusal must not lose it.
      if (e.data?.needBox) setHeldBox(null);
      fail(e);
    }
  }

  // One tap on a card that only needs an answer (returned / issue / conflict / wrong sticker number).
  async function answer(action, body, done) {
    setBusy(true);
    try { const r = await api.recountScan(action, { token: stageRef.current.token, ...body }); done(r); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  const answerReturned = () => answer('returned', {}, (r) => counted(`This pair is counted, and its status is now Returned: ${pairSay(r.item)}. It keeps the sticker that is on it. You do not need a new sticker.${r.item?.noBox ? ' Put the sticker on the LEFT shoe. Do not peel the backing.' : ''}`));
  // "Not counted" is only said once the server has closed the waiting scan (Codex QA).
  const answerSkip = (text) => answer('skip', {}, () => { setStage(null); say('warn', text); });
  const answerReturnedNo = () => answerSkip('This pair is NOT counted, because it is an order waiting to ship. Take it off the shelf and give it to Alex or Karon.');
  const answerIssueStill = () => answer('count', { issueGone: false }, (r) => counted(`This pair is counted: ${pairSay(r.item)}. The issue is still there, so the pair stays on hold. It is NOT for listing yet.`));
  const answerIssueGone = () => answer('count', { issueGone: true }, (r) => counted(`This pair is counted: ${pairSay(r.item)}. You confirmed that the issue is gone, so the pair is released. It will be submitted for listing. The PH team still closes the case.`));
  const answerAside = () => answer('aside', {}, (r) => { setStage(null); say('warn', `This pair is set aside: ${pairSay(r.item)}. Put it apart from the shelf. Somebody must decide it in the “Set aside” list before the count can close.`); load(); });
  const answerSwapDone = () => answer('count', { swapDone: true }, (r) => counted(`This pair is counted: ${pairSay(r.item)}. You confirmed that it has its own box now, so the box swap is done. It will be submitted for listing.`));
  const answerSwapWait = () => answer('count', { swapDone: false }, (r) => counted(`This pair is counted: ${pairSay(r.item)}. It is still waiting for its box swap, so it is NOT for listing yet.`));
  const answerSoldOrder = () => answerSkip('This pair is NOT counted, because it is an order. It does not need a new sticker. Take it off the shelf and give it to Alex or Karon to be packed.');
  const answerGsConvert = () => answer('gs_convert', {}, (r) => counted(`This pair is counted: ${pairSay(r.item)}. The system changed our record to the kids’ (GS) style code and size from the box. The sticker stays on the pair.`));
  const answerGsKeep = () => answer('count', {}, (r) => counted(`This pair is counted: ${pairSay(r.item)}. Our record stays as men’s. Nothing was changed.`));
  const answerConflict = (index) => answer('conflict_pick', { index }, (r) => counted(r.fixed ? `This pair is counted: ${pairSay(r.item)}. The system corrected our record to the shoe on the box label. The sticker stays on the pair.` : `This pair is counted: ${pairSay(r.item)}.`));
  const answerVinfix = (itemId) => answer('vinfix', { itemId }, (r) => counted(`This pair is counted: ${pairSay(r.item)}. Its sticker number was saved wrong in our system (${r.corrected?.from}). The system corrected it to ${r.vin}. You do not need to change the sticker.`));
  async function resolveAside(scanId, decision) {
    setBusy(true);
    try { await api.recountScan('aside_resolve', { scanId, decision }); say('ok', decision === 'count' ? 'The pair is counted. It is off the “Set aside” list.' : 'The pair is marked NOT counted. It is off the “Set aside” list.'); load(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }

  // "Box is right, fix the record": the sticker stays on the pair, the record takes the box's
  // shoe and size, and the pair is counted (the same fix Rescale Stock makes).
  async function fixRecord() {
    setBusy(true);
    try {
      const r = await api.recountScan('fix', { token: stageRef.current.token });
      counted(`This pair is counted: ${pairSay(r.item)}. The system corrected our record to the shoe and size on the box. The sticker stays on the pair. You do not need to replace it.`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  // "Same shoe, same size": the counter checked the pair in hand against the card. Counted.
  async function confirmSame(item) {
    setBusy(true);
    try {
      const r = await api.recountScan('count', { token: stageRef.current.token });
      counted(`This pair is counted: ${pairSay(r.item)}.${r.item.noBox ? ' It has no box, so take it to the No Box area.' : ''}${r.counted?.wasMissing ? ' It was marked Probably Sold, and it is back in stock now.' : ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  // A box, after a sticker: which shoe is this. Old stock is made on its sticker here, as soon
  // as the size is known.
  async function readBox(upc, st) {
    try {
      const r = await api.recountScan('box', { upc, token: st.token });
      if (!r.box) {
        setStage({ ...st, shoe: { ...(st.shoe || {}), upc } });
        return say('warn', 'We do not know that barcode. Type the style code that is printed on the box label, then press Enter.');
      }
      const next = { ...st, shoe: { sku: r.box.sku, size: r.box.size || '', name: r.box.name, image: r.box.image, upc } };
      setStage(next);
      // OLD STOCK is NOT added by the box scan (2026-12-17, after the rehearsal): the box may
      // not be this pair's, so the counter looks and taps first, as for a pair with a sticker.
      if (next.reason === 'old_stock' && next.shoe.size) { if (prefs.scanSound !== false) beepOk(); return say('warn', 'Look at the pair in your hand. If it is this shoe and this size, tap “This is the pair”.'); }
      if (r.box.size) { if (prefs.scanSound !== false) beepOk(); setFlash(null); }
      else say('warn', 'Tap the size that is printed on the box label.');
    } catch (e) { fail(e); }
  }

  async function typedSku(code, st) {
    const sku = code.toUpperCase();
    let found = null;
    try { found = (await api.searchSku(sku)).product; } catch (e) { if (e.unauthorized) return onSignOut(); }
    setStage({ ...st, shoe: { ...st.shoe, sku: found?.sku || sku, name: found?.name || st.shoe.name || '', image: found?.image || st.shoe.image || '',
      sizes: (found?.sizes || []).slice().sort(compareSizes), size: '' } });
    say('warn', 'Now tap the size that is printed on the box label.');
  }

  // The pair is made and counted: on the blank sticker scanned first (old stock), or on the
  // new sticker just scanned.
  async function addPair(newVin, st) {
    try {
      const r = await api.recountScan('add', { token: st.token, newVin, reason: st.reason, shoe: st.shoe });
      const who = pairSay(r.shoe);
      if (r.boxSwap) return counted(`This pair is counted: ${who}. We already had it as a box-swap pair with no sticker. It is now recorded under sticker ${r.vin}. It is still waiting for its box, so it is NOT for listing yet. Put the sticker on the LEFT shoe. Do not peel the backing.`);
      counted(st.reason === 'old_stock'
        ? `This pair had no sticker, so it was added to our system and counted: ${who}. It is now recorded under sticker ${r.vin}.${r.note ? ` ${r.note}` : ''}`
        : st.reason === 'sold_other'
          ? `This pair is counted under its new sticker ${r.vin}: ${who}. The old sticker ${st.oldVin} still belongs to the pair that was sold. Peel the old sticker off this box and throw it away.`
          : `This pair is counted under its new sticker ${r.vin}: ${who}.${r.retired ? ` The old sticker ${r.retired} was removed from our system. Throw the old sticker away.` : ''}`);
    } catch (e) { fail(e); }
  }
  // A size tapped. For old stock that was the last thing missing - but the pair is still only
  // added by the "This is the pair" tap (confirmOldStock), never by the size tap itself.
  function pickSize(z) {
    setStage({ ...stageRef.current, shoe: { ...stageRef.current.shoe, size: z } });
  }
  // Old stock: the counter has looked at the pair and says the shoe and size on screen are it.
  async function confirmOldStock() {
    const st = stageRef.current;
    if (st?.kind !== 'new' || st.reason !== 'old_stock' || !st.shoe.sku || !st.shoe.size) return;
    setBusy(true);
    try { await addPair(st.newVin, st); } finally { setBusy(false); }
  }

  // Scans are worked one at a time, in order — a gun fires faster than a check answers.
  function scan(raw) {
    const code = String(raw || '').trim().toUpperCase();
    setInput('');
    // THE GUIDE IS OPEN: the screen is dimmed and the counter is reading, not counting. A scan
    // now is NOT taken (it would be answered behind the overlay): the guide closes and says so.
    if (tourOpenRef.current) { if (code) scanWhileGuide(); return; }
    if (Date.now() < guideShutRef.current) { guideShutRef.current = 0; return; }   // the tail of the code that closed the guide: dropped, and that ends it
    setTyping(false);   // one typed code does not mean the next one is typed: back to the gun
    if (!code) return;
    const now = Date.now();
    // The same code twice inside 1.2 s is a double trigger (it would read as "already
    // counted"): no real pair repeats a code that fast.
    if (recentRef.current[code] && now - recentRef.current[code] < 1200) return;
    recentRef.current[code] = now;
    setScanSeq((n) => n + 1);
    queue.current = queue.current.then(async () => { setBusy(true); codeRef.current = code; try { await handleScan(code); } finally { codeRef.current = ''; setBusy(false); } }).catch(() => {});
  }

  async function download(list, name) {
    try {
      const { rows } = await api.recountReport(list, recount.id);
      const cols = {
        remaining: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Status', (r) => statusLabel(r.status)], ['Old shelf on record (not used)', 'location_code'],
          ['Received', 'received'], ['Batch', 'batch_code'], ['Supplier', 'supplier_name'], ...(admin ? [['Cost', 'cost']] : [])],
        not_found: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Status before', (r) => statusLabel(r.status)], ['Old shelf on record (not used)', 'location_code'],
          ...(admin ? [['Cost', 'cost']] : []), ['Put back', (r) => (r.restored_at ? when(r.restored_at) : '')]],
        counted: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Location', (r) => siteName(r.site)], ['Stock', (r) => (r.old_stock ? 'Old stock' : 'New stock')],
          ['Status', (r) => statusLabel(r.status)], ['Old shelf on record (not used)', 'location_code'],
          ...(admin ? [['Cost', 'cost']] : []), ['By', 'who'], ['When (EST)', (r) => when(r.recounted_at)]],
        changes: [['What', (r) => (r.result === 'retired' ? 'Old sticker removed' : r.reason === 'old_stock' ? 'Old stock added' : 'New sticker')], ['Why', (r) => NEW_STICKER_REASONS[r.reason] || r.reason || ''],
          ['VIN', 'vin'], ['Other VIN', 'replaced_vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Box barcode', 'upc'], ['Location', (r) => siteName(r.site)],
          ['Note', 'note'], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        refused: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Why not counted', 'note'], ['Location', (r) => siteName(r.site)], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        sites: [['Location', (r) => siteName(r.site)], ['Pairs counted', 'pairs'], ['New stock', 'new_stock'], ['Old stock', 'old_stock'], ['By', 'people'], ['Last scan (EST)', (r) => when(r.last_at)]],
      }[list];
      downloadCSV(`recount-${name}-${estToday()}.csv`, toCsv(rows, cols));
    } catch (e) { fail(e); }
  }

  const tabs = [['count', 'Count'], ['progress', 'Progress'], ...(admin ? [['close', 'Close the count']] : [])];
  const cur = tabs.some(([k]) => k === tab) ? tab : 'count';

  return (
    <div className="app">
      <TopBar title="Recount" onHome={onHome} onSignOut={onSignOut} />
      <div className="wrap-narrow rcn">
        <div className="tabs rcn-tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={cur === k} className={`tab ${cur === k ? 'active' : ''}`} onClick={() => setTab(k === 'count' ? '' : k)}>{label}</button>
          ))}
        </div>
        {loadErr && <div className="error">{loadErr}</div>}
        {/* The old-stock list and its Shopify check live on the Count Existing Stock page, which
            has no Home card any more (2026-12-17): this is the way in. */}
        {cur === 'progress' && (
          <p className="muted sm rcn-oldstock-link">
            Old stock: <a href="/existing-stock?tab=counted" data-testid="rcn-old-stock-link">Counted old stock and Shopify check →</a>
          </p>
        )}

        {data && !open && cur !== 'close' && (
          <div className="card rcn-closed" data-testid="rcn-no-count">
            <b>{recount ? `“${recount.name}” is closed.` : 'No count has been started yet.'}</b>
            <p className="muted sm">{admin ? 'Start a count on the “Close the count” tab.' : 'Nothing to scan right now. Ask Alex or Karon when the count starts.'}</p>
          </div>
        )}

        {cur === 'count' && open && (
          <>
            <section className="card rcn-scan" aria-label="Scan">
              {/* WHERE: always on screen, large and in the location's own colour — a location left
                  on the wrong value files every pair in the wrong place. */}
              {site && (
                <div className={`rcn-where rcn-where--${site}`} style={whereColour(site, siteList)} data-testid="recount-where">
                  <div>
                    <span className="rcn-where-lbl">Counting at</span>
                    <span className="rcn-where-name"><Icon name="pin" /> {siteName(site)}</span>
                    <span className="rcn-where-sub">You counted {myPairsAt(site).toLocaleString()} here.</span>
                  </div>
                  <button type="button" className="btn sm" onClick={() => setChanging((v) => !v)}>{changing ? 'Keep' : 'Change'}</button>
                </div>
              )}
              {(!site || changing) && (
                <label className="rcn-site">
                  <span className="muted sm">{site ? 'Change the location to' : 'Counting at'}</span>
                  <select value={site} onChange={(e) => pickSite(e.target.value)} data-testid="recount-site" aria-label="Counting at">
                    <option value="">Pick a location…</option>
                    {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    <option value={ADD_SITE}>＋ Add a new location…</option>
                  </select>
                </label>
              )}
              {addingSite && (
                <form className="rcn-site rcn-site-add" data-testid="recount-site-add" onSubmit={(e) => { e.preventDefault(); saveNewSite(); }}>
                  <span className="muted sm">Type the name of the new location. It is saved for everyone, and you will count there.</span>
                  <input autoFocus value={newSite} maxLength={60} onChange={(e) => { setNewSite(e.target.value); setSiteError(''); }}
                    placeholder="For example: Manheim Pod 5" aria-label="Name of the new location" data-testid="recount-site-name" />
                  {siteError && <span className="rcn-site-err" role="alert">{siteError}</span>}
                  <div className="rcn-actions">
                    <button type="submit" className="btn primary sm" disabled={siteBusy} data-testid="recount-site-save">{siteBusy ? 'Saving…' : 'Save and count here'}</button>
                    <button type="button" className="btn ghost sm" disabled={siteBusy} onClick={() => { setAddingSite(false); setSiteError(''); setScanSeq((x) => x + 1); }}>Cancel</button>
                  </div>
                </form>
              )}

              {!site && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">1</span><span><b>Pick where you are counting.</b> Then scan.</span></div>}
              {site && !stage && !heldBox && !noBoxNext && (
                <div className="rcn-step" data-testid="rcn-step-box"><span className="rcn-step-n">2</span><span>Scan the <b>barcode on the box</b>. Then scan the <b>sticker</b> that is on it. If the box has no sticker, put a <b>blank sticker</b> from the roll on it first. If the barcode will not scan, <b>type the style code</b>.</span></div>
              )}
              {site && !stage && heldBox && !heldBox.typed && (
                <div className={`rcn-held${heldBox.box?.sku ? '' : ' rcn-held--unknown'}`} role="status" data-testid="rcn-held-box">
                  <div className="rcn-held-head">{heldBox.box?.sku ? <>✓ The box is scanned. Now scan the <b>sticker</b> that is on this box.</> : <>We do not know this barcode.</>}</div>
                  {heldBox.box?.sku
                    ? <Shoe shoe={heldBox.box} />
                    : <p className="rcn-note">The barcode {heldBox.upc} is not in our records. You can scan the sticker now and check the pair by eye. Or you can type the style code that is printed on the box label.</p>}
                  <div className="rcn-actions">
                    {!heldBox.box?.sku && <button type="button" className="btn primary sm" data-testid="rcn-type-instead"
                      onClick={() => { setHeldBox(null); setFlash(null); setTyping(true); setTimeout(() => inputRef.current?.focus(), 0); }}>Type the style code instead</button>}
                    <button type="button" className="btn ghost sm" data-testid="rcn-skip-box"
                      onClick={() => { setHeldBox(null); setFlash(null); setScanSeq((x) => x + 1); }}>Skip this box</button>
                  </div>
                </div>
              )}
              {site && !stage && heldBox?.typed && (
                <div className="rcn-held" role="status" data-testid="rcn-held-typed">
                  <div className="rcn-held-head">{heldBox.box.size ? <>✓ You entered this shoe and size. Now scan the <b>sticker</b> that is on the pair.</> : <>You typed a style code. Tap the <b>size</b> that is printed on the box label. The pair is not counted yet.</>}</div>
                  <Shoe shoe={heldBox.box} />
                  <SizePicker shoe={heldBox.box} suffix={heldBox.suffix || ''} onOpen={() => setScanSeq((n) => n + 1)}
                    onSuffix={(x) => setHeldBox({ ...heldBox, suffix: x, box: { ...heldBox.box, size: '' } })}
                    onPick={(z) => { setHeldBox({ ...heldBox, box: { ...heldBox.box, size: z } }); setFlash(null); setScanSeq((n) => n + 1); }} />
                  <p className="rcn-note">A typed style code is not proof. After the sticker scan you will still check the pair by eye.</p>
                  <div className="rcn-actions">
                    <button type="button" className="btn ghost sm" data-testid="rcn-skip-box"
                      onClick={() => { setHeldBox(null); setFlash(null); setScanSeq((x) => x + 1); }}>Skip this shoe</button>
                  </div>
                </div>
              )}
              {site && !stage && !heldBox && noBoxNext && (
                <div className="rcn-held rcn-held--unknown" role="status" data-testid="rcn-nobox-next">
                  <div className="rcn-held-head">“No barcode” is ON. Now scan the <b>sticker</b> that is on the pair.</div>
                  <p className="rcn-note">You will check this pair by eye. It is not counted until you answer the card. If you can read the style code on the label, type it first: that helps the system find a wrong sticker. This switch is for one pair only.</p>
                  <button type="button" className="btn ghost sm" onClick={() => { setNoBoxNext(false); setScanSeq((x) => x + 1); }}>Turn “No barcode” off. This box has a barcode.</button>
                </div>
              )}
              {site && !stage && noBoxPair && (
                <div className="rcn-held rcn-held--unknown" role="status" data-testid="rcn-nobox-pair">
                  <div className="rcn-held-head">“No box” is ON for this pair only.</div>
                  <p className="rcn-note">1. Scan the barcode on the <b>tongue label</b> inside the shoe. If it is not clear or there is none, <b>type the style code</b> from the tongue label.<br />2. Scan the sticker. If the pair has no sticker, take a blank one from the roll.<br />3. Put the sticker on the <b>LEFT shoe</b>. <b>Do not peel the backing.</b><br />The pair is counted after the sticker scan.</p>
                </div>
              )}
              {stage?.kind === 'check' && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">3</span><span>Look at the pair in your hand, then <b>tap Same or Different</b> below. The pair is not counted until you tap.</span></div>}
              {stage?.kind === 'mismatch' && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">3</span><span>The box and the sticker <b>do not match</b>. The pair is not counted until you choose what to do below.</span></div>}
              {stage?.kind === 'new' && stage.reason === 'old_stock' && !stage.shoe.sku && (
                <div className="rcn-ask" role="alert">
                  <span className="rcn-ask-head">This sticker is blank, and we do not know which shoe is in the box.</span>
                  <span>Scan the <b>barcode on the box</b> again, or tap <b>Type</b> and enter the style code.</span>
                  <span className="rcn-vin">{stage.newVin}</span>
                </div>
              )}

              {/* The answer to the last scan sits ABOVE the field: it is the one thing to look at. */}
              <Toast kind={flash?.kind} text={flash?.text} at={flash?.at} onClose={() => setFlash(null)} />
              <form className="rcn-scanrow" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
                {/* Never disabled: a disabled field is blurred, and a gun's next barcode lands nowhere. */}
                <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off" aria-label="Scan or type a code"
                  inputMode={typing ? 'text' : 'none'}
                  placeholder={!site ? 'Pick a location first'
                    : stage?.kind === 'new' && stage.reason === 'old_stock' ? (stage.shoe.sku && stage.shoe.size ? 'Tap “This is the pair” below' : 'Scan the barcode on the box')
                    : stage?.kind === 'new' ? (stage.shoe.sku && stage.shoe.size ? 'Scan the NEW sticker' : 'Scan the barcode on the box')
                    : stage?.kind === 'check' ? 'Tap Same or Different below'
                    : stage && stage.kind !== 'new' && stage.kind !== 'check' ? 'Tap a button on the card below'
                    : heldBox?.typed && !heldBox.box.size ? 'Tap the size above'
                    : heldBox || noBoxNext ? 'Now scan the sticker'
                    : typing ? 'Type the style code, then press Enter'
                    : 'Scan the barcode on the box'}
                  value={input} onChange={(e) => setInput(e.target.value)} />
                {/* Never disabled either: a disabled submit button swallows the gun's Enter. */}
                <button className="btn primary">Enter</button>
              </form>
              <div className="rcn-tools">
                <button type="button" className={`btn sm ${typing ? 'primary' : 'ghost'}`} title="Type instead of scanning"
                  onClick={() => { const on = !typing; setTyping(on); if (on) setTimeout(() => inputRef.current?.focus(), 0); else inputRef.current?.blur(); }}>⌨ Type the style code</button>
                <button type="button" className={`btn sm ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera">
                  <Icon name="camera" /> {showCam ? 'Close camera' : 'Camera'}
                </button>
              </div>
              {/* NOT ways to scan: facts about the pair in hand (owner + Codex, 2026-12-22). Their own
                  panel, two independent switches (both can be true), each one pair only. */}
              {site && !stage && (
                <div className="rcn-thispair" role="group" aria-label="This pair" data-testid="rcn-thispair">
                  <div className="rcn-thispair-cap">This pair</div>
                  <div className="rcn-thispair-row">
                    {!heldBox && (
                      <button type="button" className={`rcn-state${noBoxNext ? ' on' : ''}`} aria-pressed={noBoxNext} data-testid="rcn-no-barcode" title="The box has no barcode, or it will not scan"
                        onClick={() => { setNoBoxNext(!noBoxNext); setFlash(null); setScanSeq((x) => x + 1); }}>
                        <span className="rcn-state-ico" aria-hidden="true">{noBoxNext ? '✓' : '🚫'}</span>
                        <span className="rcn-state-txt"><b>No barcode</b><small>{noBoxNext ? 'It is ON. Tap to turn it off.' : 'You check the pair by eye.'}</small></span>
                      </button>
                    )}
                    <button type="button" className={`rcn-state${noBoxPair ? ' on' : ''}`} aria-pressed={noBoxPair} data-testid="rcn-no-box" title="The pair in your hand has no box"
                      onClick={() => { setNoBoxPair(!noBoxPair); setFlash(null); setScanSeq((x) => x + 1); }}>
                      <span className="rcn-state-ico" aria-hidden="true">{noBoxPair ? '✓' : '📦'}</span>
                      <span className="rcn-state-txt"><b>No box</b><small>{noBoxPair ? 'It is ON. Tap to turn it off.' : 'The sticker goes on the shoe.'}</small></span>
                    </button>
                  </div>
                </div>
              )}
              {showCam && (
                <Suspense fallback={<p className="muted">Loading camera…</p>}>
                  <CameraScanner continuous mode="rescale" onDetected={scan} onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
                </Suspense>
              )}
            </section>

            {stage?.kind === 'check' && (
              <section className="card rcn-pair" aria-label="Check this pair">
                <Bar tone="info" sub="Look at the pair in your hand. Then tap one of the buttons below.">Check this pair by eye.</Bar>
                <div className="rcn-pair-head">The sticker says</div>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.item.noBox && <p className="rcn-note">Our record says this pair has <b>no box</b>. After it is counted, take it to the No Box area.</p>}
                {stage.item.held && <p className="rcn-note">This pair is <b>held for an open issue</b>. If you count it, it stays on hold and it is not for listing yet.</p>}
                {stage.why && <p className="rcn-note rcn-note--warn" data-testid="rcn-eye-why">{EYE_WHY[stage.why] || ''}</p>}
                <p className="rcn-note"><b>Look at the pair in your hand.</b> Is it this shoe, and is it this size? Nothing is counted until you tap a button.</p>
                <div className="rcn-actions rcn-answer">
                  <button type="button" className="btn ok" disabled={busy} onClick={() => confirmSame(stage.item)}>✓ Same shoe, same size. Count this pair.</button>
                  <button type="button" className="btn danger" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'wrong_sticker', token: stage.token, oldVin: stage.item.vin, shoe: {} }); setFlash(null); }}>✗ Different shoe or size. This pair needs a new sticker.</button>
                </div>
                <div className="rcn-actions">
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'mismatch' && (
              <section className="card rcn-pair rcn-pair--bad" aria-label="Box and sticker do not match" data-testid="rcn-mismatch">
                <Bar tone="stop" sub="Nothing is counted until you tap one of the buttons.">The box and the sticker do NOT match.</Bar>
                <div className="rcn-two">
                  <div className="rcn-side" data-side="box">
                    <div className="rcn-side-lbl">The BOX says</div>
                    <Shoe shoe={stage.box} />
                  </div>
                  <div className="rcn-side" data-side="sticker">
                    <div className="rcn-side-lbl">The STICKER says</div>
                    <Shoe shoe={stage.item} vin={stage.item.vin} />
                  </div>
                </div>
                <p className="rcn-note"><b>Open the box and look at the pair.</b> Compare the pair with the label on the box. Then tap one button.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-scan-again" onClick={dropStage}>
                    ↺ Scan again.<small>I scanned the wrong box or the wrong sticker. Nothing changes.</small></button>
                  <button type="button" className="btn ok" disabled={busy || stage.item.held} data-testid="rcn-fix-record" onClick={fixRecord}>
                    ✓ The box is right. Fix our record.<small>The pair inside is {pairText(stage.box.sku, stage.box.size)}. The system corrects our record by itself. The sticker stays on this pair. You do not replace it.</small></button>
                  <button type="button" className="btn danger" disabled={busy} data-testid="rcn-new-sticker"
                    onClick={() => { setStage({ kind: 'new', reason: 'wrong_sticker', token: stage.token, oldVin: stage.item.vin, shoe: { sku: stage.box.sku, size: stage.box.size || '', name: stage.box.name, image: stage.box.image, upc: stage.box.upc } }); setFlash(null); }}>
                    ✗ This sticker belongs to another pair.<small>The sticker was put on the wrong box. This pair gets a new sticker from the roll.</small></button>
                </div>
                {stage.item.held && <p className="rcn-note">This pair is <b>held for an open issue</b>, so its record cannot be changed here. It is not counted. Set the pair aside and tell Alex or Karon.</p>}
              </section>
            )}

            {stage?.kind === 'returned' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Sold or shipped pair on the shelf" data-testid="rcn-returned">
                <Bar tone="warn" sub="But the pair is in your hand.">Our record says this pair was {stage.was === 'sold' ? 'SOLD' : 'SHIPPED'}.</Bar>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.checked !== 'box' && <p className="rcn-note rcn-note--warn">The barcode could not be checked. Look at the pair: is it this shoe and this size? It is not counted until you tap a button.</p>}
                <p className="rcn-note"><b>Is this pair staying on the shelf?</b> A pair that was returned is counted and keeps its sticker. An order that still has to ship is not counted.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  <button type="button" className="btn ok" disabled={busy} data-testid="rcn-returned-yes" onClick={answerReturned}>✓ Yes, the pair stays on the shelf. Count it.<small>Its status becomes Returned. It keeps the sticker that is on it. You do not need a new sticker.</small></button>
                  <button type="button" className="btn ghost" disabled={busy} data-testid="rcn-returned-no" onClick={answerReturnedNo}>✗ No, it is an order waiting to ship.<small>It is NOT counted. Take it off the shelf and give it to Alex or Karon.</small></button>
                </div>
              </section>
            )}

            {stage?.kind === 'issue' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Pair held for an issue" data-testid="rcn-issue">
                <Bar tone="warn" sub="Somebody reported a problem with this pair.">This pair is held for an issue.</Bar>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.checked !== 'box' && <p className="rcn-note rcn-note--warn">{EYE_WHY[stage.why] || ''} Check the shoe and the size by eye too.</p>}
                <p className="rcn-note"><b>First look at the pair: is the problem still there?</b> The pair is not counted until you answer. Your answer decides whether this pair can be listed for sale.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-issue-count" onClick={answerIssueStill}>The issue is still there. Count the pair.<small>The pair is counted. It stays on hold. It is NOT for listing yet.</small></button>
                  {stage.canRelease
                    ? <button type="button" className="btn ok" disabled={busy} data-testid="rcn-issue-gone" onClick={answerIssueGone}>✓ I checked: the issue is gone. Count the pair.<small>The pair is counted and released. It will be submitted for listing. The PH team still closes the case.</small></button>
                    : <p className="rcn-note" data-testid="rcn-issue-locked">This pair is marked <b>not sellable</b>, or its case is about more than this pair. It stays on hold even if the problem looks fixed.</p>}
                  <button type="button" className="btn ghost" disabled={busy} data-testid="rcn-issue-aside" onClick={answerAside}>⏸ I cannot check it now. Set this pair aside.<small>The pair is not counted yet. The count cannot close until somebody decides it.</small></button>
                  <button type="button" className="btn ghost" disabled={busy} data-testid="rcn-issue-cancel" onClick={() => answerSkip('This pair is NOT counted. Take it off the shelf and give it to Alex or Karon.')}>✗ Do not count this pair.<small>Take the pair off the shelf and give it to Alex or Karon.</small></button>
                </div>
              </section>
            )}

            {stage?.kind === 'swap' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Pair waiting for a box swap" data-testid="rcn-swap">
                <Bar tone="warn" sub="A box-swap pair came without its own box.">Our record says this pair is waiting for a box swap.</Bar>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.checked === 'box'
                  ? <p className="rcn-note"><b>The box you scanned matches this pair.</b> Is the pair inside this box now, and is this its own box? The pair is not counted until you answer. Your answer decides whether this pair can be listed for sale.</p>
                  : <p className="rcn-note rcn-note--warn">{EYE_WHY[stage.why] || ''} Without a scanned barcode, a finished box swap cannot be confirmed here. To confirm it, tap Cancel. The pair is then not counted. Scan the barcode on its box first, then the sticker.</p>}
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  {stage.checked === 'box' && <button type="button" className="btn ok" disabled={busy} data-testid="rcn-swap-done" onClick={answerSwapDone}>✓ Yes, the pair has its own box now. Count it.<small>The box swap is done. The pair will be submitted for listing.</small></button>}
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-swap-wait" onClick={answerSwapWait}>No, it is still waiting for its box. Count it.<small>The pair is counted. It stays a box-swap pair. It is NOT for listing yet.</small></button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'soldother' && (
              <section className="card rcn-pair rcn-pair--bad" aria-label="Sold sticker on a different shoe" data-testid="rcn-soldother">
                <Bar tone="stop" sub="And the box in your hand is a different shoe.">Our record says this sticker belongs to a pair that was {stage.was === 'sold' ? 'SOLD' : 'SHIPPED'}.</Bar>
                <div className="rcn-two">
                  <div className="rcn-side" data-side="box"><div className="rcn-side-lbl">The BOX in your hand</div><Shoe shoe={stage.box} /></div>
                  <div className="rcn-side" data-side="sticker"><div className="rcn-side-lbl">The pair this STICKER belongs to ({stage.was})</div><Shoe shoe={stage.item} vin={stage.item.vin} /></div>
                </div>
                <p className="rcn-note"><b>Check the order status first.</b> Is the pair in your hand still an order that has to ship? Ask Alex or Karon if you do not know. Do not guess. The pair is not counted until you choose.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-soldother-order" onClick={answerSoldOrder}>This pair is still an order.<small>It is NOT counted. Do not add a sticker. Take it off the shelf and give it to Alex or Karon to be packed.</small></button>
                  <button type="button" className="btn danger" disabled={busy} data-testid="rcn-soldother-new"
                    onClick={() => { setStage({ kind: 'new', reason: 'sold_other', token: stage.token, oldVin: stage.item.vin, shoe: { sku: stage.box.sku, size: stage.box.size || '', name: stage.box.name, image: stage.box.image, upc: stage.box.upc } }); setFlash(null); }}>
                    I checked: this pair is NOT an order.<small>It stays on the shelf. The sticker belongs to the pair that was sold, so this pair needs its own new sticker.</small></button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'gs' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Kids box, saved as men's" data-testid="rcn-gs">
                <Bar tone="warn" sub="It is the same pair, written in two ways.">The box is a kids’ (GS) shoe. Our record says men’s.</Bar>
                <div className="rcn-two">
                  <div className="rcn-side" data-side="box"><div className="rcn-side-lbl">The BOX says (kids’)</div><Shoe shoe={{ ...stage.item, sku: stage.gs.sku, size: stage.gs.size, name: stage.gs.name || stage.item.name }} /></div>
                  <div className="rcn-side" data-side="sticker"><div className="rcn-side-lbl">Our RECORD says (men’s)</div><Shoe shoe={stage.item} vin={stage.item.vin} /></div>
                </div>
                <p className="rcn-note"><b>This pair was received under the men’s style code.</b> If you convert it, the system puts the kids’ style code and size from the box on our record. The sticker stays on the pair, and the pair is counted.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  <button type="button" className="btn ok" disabled={busy} data-testid="rcn-gs-convert" onClick={answerGsConvert}>✓ Convert our record to kids’ (GS). Count the pair.<small>Our record becomes {pairText(stage.gs.sku, stage.gs.size)}. The sticker stays on the pair.</small></button>
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-gs-keep" onClick={answerGsKeep}>Keep our record as men’s. Count the pair.<small>Nothing is changed on our record.</small></button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'conflict' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="One barcode, two shoes" data-testid="rcn-conflict">
                <Bar tone="warn" sub="Our own records disagree about this barcode.">This barcode is saved as {stage.variants.length} different shoes.</Bar>
                <p className="rcn-note"><b>Read the label on the box</b>: the style code and the size. Then tap the button that says the same. The pair is then counted.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  {stage.variants.map((v, i) => (
                    <button type="button" key={`${v.sku}|${v.size}`} className="btn primary" disabled={busy} data-testid="rcn-conflict-pick" onClick={() => answerConflict(i)}>
                      {v.sku} · size {v.size}<small>{v.name || ''}</small></button>
                  ))}
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ I am not sure. Do not count this pair.<small>Set the pair aside and ask Alex or Karon.</small></button>
                </div>
                <p className="rcn-note">Our record for this sticker says <b>{pairText(stage.item.sku, stage.item.size)}</b>. If the label says a different one, the system corrects our record, the sticker stays on the pair, and the pair is counted.</p>
              </section>
            )}

            {stage?.kind === 'vinfix' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Sticker number saved wrong" data-testid="rcn-vinfix">
                <Bar tone="warn" sub="We hold this same shoe and size under a sticker number that was saved wrong.">We may already have this pair in our system.</Bar>
                <Shoe shoe={stage.box} vin={stage.newVin} />
                <p className="rcn-note"><b>Was this sticker already on the pair before today?</b> If yes, it is most likely the pair below, and the system corrects its sticker number to {stage.newVin}. The sticker stays on the pair, and the pair is counted. If you just put this sticker on, the pair is added with this sticker and counted.</p>
                <div className="rcn-actions rcn-answer rcn-answer--col">
                  {stage.cands.map((c) => (
                    <button type="button" key={c.id} className="btn ok" disabled={busy} data-testid="rcn-vinfix-yes" onClick={() => answerVinfix(c.id)}>
                      ✓ Yes, it is that pair. Correct its sticker number.<small>Our system saved it as {c.vin}. The sticker stays on the pair.</small></button>
                  ))}
                  <button type="button" className="btn primary" disabled={busy} data-testid="rcn-vinfix-no"
                    onClick={() => { setStage({ kind: 'new', reason: 'old_stock', token: stage.token, newVin: stage.newVin, shoe: { ...stage.box } }); setFlash(null); }}>No, I just put this sticker on. Add it as a new pair.</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'already' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Already counted">
                <Bar tone="warn" sub="Nothing was counted now.">This sticker was ALREADY COUNTED.</Bar>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.box?.sku && (
                  <p className="rcn-note rcn-note--warn" data-testid="rcn-already-box"><b>The box you scanned is a different shoe:</b> {stage.box.name || stage.box.sku}, {pairText(stage.box.sku, stage.box.size)}. If this is another pair that wears the same sticker number, tap the second button. That pair is not counted yet.</p>
                )}
                <p className="rcn-note">This sticker was counted {stage.counted?.at ? `at ${estTime(stage.counted.at)} EST` : 'earlier'}{stage.counted?.siteLabel ? ` at ${stage.counted.siteLabel}` : ''}{stage.counted?.by ? ` by ${stage.counted.by}` : ''}.</p>
                <div className="rcn-actions">
                  <button type="button" className="btn primary" disabled={busy} onClick={dropStage}>✓ Scanned twice. There is nothing to do.</button>
                  <button type="button" className="btn ghost" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'duplicate_sticker', token: stage.token, oldVin: stage.item.vin, shoe: stage.box?.sku ? { sku: stage.box.sku, size: stage.box.size || '', name: stage.box.name, image: stage.box.image, upc: stage.box.upc } : { sku: stage.item.sku, size: stage.item.size, name: stage.item.name, image: stage.item.image, upc: stage.item.upc } }); setFlash(null); }}>A second pair has this same sticker number. Give it a new sticker.</button>
                </div>
              </section>
            )}

            {stage?.kind === 'new' && (
              <section className="card rcn-pair rcn-pair--new" aria-label="New sticker">
                <Bar tone={stage.reason === 'old_stock' ? 'info' : 'warn'} sub={stage.reason === 'old_stock' ? 'The pair is added to our system when you confirm it.' : 'Take a new sticker from the roll for this pair.'}>{NEW_HEAD[stage.reason]}</Bar>
                <Shoe shoe={stage.shoe} vin={stage.reason === 'old_stock' ? stage.newVin : undefined} />
                {!stage.shoe.sku && stage.reason === 'old_stock' && (
                  <p className="rcn-note"><b>Scan the barcode on the box</b> that you put this sticker on. If it will not scan, type the style code that is printed on the box label. The pair is not counted until you confirm it.</p>
                )}
                {!stage.shoe.sku && stage.reason !== 'old_stock' && (
                  <p className="rcn-note"><b>Scan the barcode on the box</b>, so that we know which shoe this is. If it will not scan, type the style code that is printed on the box label. The pair is not counted until you confirm it.</p>
                )}
                {stage.shoe.sku && (
                  <SizePicker shoe={stage.shoe} suffix={stage.suffix || ''} onOpen={() => setScanSeq((n) => n + 1)}
                    onSuffix={(x) => setStage({ ...stage, suffix: x, shoe: { ...stage.shoe, size: '' } })}
                    onPick={pickSize} />
                )}
                {stage.shoe.sku && stage.shoe.size && stage.reason !== 'old_stock' && (
                  <ol className="rcn-todo">
                    {stage.oldVin && <li>{stage.reason === 'duplicate_sticker' ? <>Leave the first pair as it is. On <b>this</b> pair, peel off or cover the old sticker.</> : <>Peel off or cover the old sticker <span className="rcn-vin">{stage.oldVin}</span>.</>}</li>}
                    <li>Put a <b>new sticker</b> from the roll on the box.</li>
                    <li><b>Scan the new sticker.</b> The pair is then counted under the new sticker.</li>
                  </ol>
                )}
                {stage.reason === 'old_stock' && stage.shoe.sku && stage.shoe.size && (
                  <p className="rcn-note" data-testid="rcn-old-confirm-note"><b>Look at the pair in your hand.</b> Is it this shoe, and is it this size? Nothing is added until you tap the green button. If the size is wrong, tap <b>Change size</b>. If the shoe is wrong, scan the right box or tap Cancel. After Cancel the pair is not counted.</p>
                )}
                <div className="rcn-actions rcn-answer">
                  {/* Old stock is added ONLY by this tap: the box scan and the size tap just fill the card. */}
                  {stage.reason === 'old_stock' && stage.shoe.sku && stage.shoe.size && (
                    <button type="button" className="btn ok" disabled={busy} onClick={confirmOldStock} data-testid="rcn-old-confirm">✓ This is the pair. Add it and count it.</button>
                  )}
                </div>
                <div className="rcn-actions">
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>✗ Cancel. This pair is NOT counted.</button>
                </div>
              </section>
            )}

            {!stage && progress?.aside?.length > 0 && (
              <section className="card rcn-pair--warn" aria-label="Set aside" data-testid="rcn-aside">
                <Bar tone="warn" sub="The count cannot close until each one is decided.">{progress.aside.length === 1 ? '1 pair is set aside and waits' : `${progress.aside.length} pairs are set aside and wait`} for a decision.</Bar>
                <ol className="rcn-log">
                  {progress.aside.map((a) => (
                    <li key={a.id} data-testid="rcn-aside-row">
                      <span><b>{a.name || a.sku}</b> · {pairText(a.sku, a.size)}</span>
                      <span className="muted sm">{a.vin} · {siteName(a.site)} · set aside by {a.who || '—'} at {estTime(a.created_at)} EST</span>
                      <span className="rcn-actions">
                        <button type="button" className="btn ok sm" disabled={busy} onClick={() => resolveAside(a.id, 'count')}>✓ I checked this pair. Count it.</button>
                        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => resolveAside(a.id, 'dismiss')}>✗ Do not count this pair.</button>
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {!stage && progress?.mine?.length > 0 && (
              <section className="card" aria-label="My last scans">
                <div className="rcn-pair-head">My last scans <span className="muted sm">· newest first</span></div>
                <ol className="rcn-log">
                  {/* The same "not counted" line for one sticker, several times in a row: shown once with ×n. Every row stays in the CSV. */}
                  {progress.mine.reduce((out, s) => {
                    const line = scanLine(s); const last = out[out.length - 1];
                    if (last && s.result === 'refused' && last.s.result === 'refused' && last.line === line && last.s.vin === s.vin) last.n += 1;
                    else out.push({ s, line, n: 1 });
                    return out;
                  }, []).map(({ s, line, n }) => (
                    <li key={s.id} className={s.result === 'refused' ? 'bad' : s.result === 'set_aside' ? 'bad' : ''}>
                      <span>{line}{n > 1 ? ` · ×${n}` : ''}</span>
                      <span className="muted sm">{s.vin || ''}{s.site ? ` · ${siteName(s.site)}` : ''} · {estTime(s.created_at)} EST</span>
                      {open && s.vin && (s.result === 'counted' || s.result === 'new_sticker') && sizeFix?.id !== s.id && shoeFix?.id !== s.id && (
                        <div className="rcn-fix-btns">
                          <button type="button" className="btn ghost sm rcn-sizefix-btn" data-testid="rcn-size-fix"
                            onClick={() => { setShoeFix(null); setSizeFix({ id: s.id, vin: s.vin, size: '', busy: false, error: '' }); }}>Wrong size?</button>
                          <button type="button" className="btn ghost sm rcn-sizefix-btn" data-testid="rcn-shoe-fix"
                            onClick={() => { setSizeFix(null); setShoeFix({ id: s.id, vin: s.vin, from: s.sku || '', sku: '', found: null, busy: false, error: '' }); }}>Wrong shoe?</button>
                        </div>
                      )}
                      {shoeFix?.id === s.id && (
                        <form className="rcn-sizefix" data-testid="rcn-shoe-form" onSubmit={(e) => { e.preventDefault(); if (shoeFix.found) saveShoeFix(); else findShoeFix(); }}>
                          <span className="muted sm">Type the style code of the shoe that is in the box of {s.vin}. The pair stays counted, and its size is not changed.</span>
                          <input autoFocus disabled={shoeFix.busy} value={shoeFix.sku} maxLength={40} autoCapitalize="characters" autoCorrect="off" placeholder="For example: DD1391-100"
                            onChange={(e) => setShoeFix({ ...shoeFix, sku: e.target.value, found: null, error: '' })} aria-label="The style code of the shoe" data-testid="rcn-shoe-input" />
                          {shoeFix.found && (
                            <div className="rcn-shoefix-found" data-testid="rcn-shoe-found">
                              {shoeFix.found.image && <img src={shoeFix.found.image} alt="" />}
                              <span>We found this shoe: <b>{shoeFix.found.name}</b> · {shoeFix.found.sku}. Look at the pair. If it is this shoe, save it.</span>
                            </div>
                          )}
                          {shoeFix.error && <span className="rcn-site-err" role="alert">{shoeFix.error}</span>}
                          <div className="rcn-actions">
                            {shoeFix.found
                              ? <button type="submit" className="btn primary sm" disabled={shoeFix.busy} data-testid="rcn-shoe-save">{shoeFix.busy ? 'Saving…' : 'It is this shoe. Save it.'}</button>
                              : <button type="submit" className="btn primary sm" disabled={shoeFix.busy} data-testid="rcn-shoe-find">{shoeFix.busy ? 'Looking…' : 'Find the shoe'}</button>}
                            <button type="button" className="btn ghost sm" disabled={shoeFix.busy} onClick={() => { setShoeFix(null); setScanSeq((x) => x + 1); }}>Cancel</button>
                          </div>
                        </form>
                      )}
                      {sizeFix?.id === s.id && (
                        <form className="rcn-sizefix" data-testid="rcn-size-form" onSubmit={(e) => { e.preventDefault(); saveSizeFix(); }}>
                          <span className="muted sm">Type the size that is printed on the box label of {s.vin}. The pair stays counted.</span>
                          <input autoFocus value={sizeFix.size} maxLength={8} inputMode="decimal" placeholder="For example: 12"
                            onChange={(e) => setSizeFix({ ...sizeFix, size: e.target.value, error: '' })} aria-label="The size on the box label" data-testid="rcn-size-input" />
                          {sizeFix.error && <span className="rcn-site-err" role="alert">{sizeFix.error}</span>}
                          <div className="rcn-actions">
                            <button type="submit" className="btn primary sm" disabled={sizeFix.busy} data-testid="rcn-size-save">{sizeFix.busy ? 'Saving…' : 'Save the size'}</button>
                            <button type="button" className="btn ghost sm" disabled={sizeFix.busy} onClick={() => { setSizeFix(null); setScanSeq((x) => x + 1); }}>Cancel</button>
                          </div>
                        </form>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}

        {cur === 'progress' && admin && !open && fixRefused && <div className="rcn-flash rcn-flash--err" role="alert" data-testid="rcn-fix-refused">{fixRefused}</div>}
        {cur === 'progress' && recount && progress && (
          <>
            <section className="card" aria-label="Progress">
              <div className="rcn-pair-head">{recount.name} · {open ? 'open' : 'closed'}</div>
              <p className="muted sm">Started {when(recount.started_at)} by {recount.started_by || '—'}{recount.closed_at ? ` · closed ${when(recount.closed_at)} by ${recount.closed_by || '—'}` : ''}</p>
              <div className="rcn-tiles">
                <div className="rcn-tile ok"><span className="rcn-tile-n">{progress.counted.toLocaleString()}</span><span>Pairs counted</span></div>
                {open
                  ? <div className="rcn-tile warn"><span className="rcn-tile-n">{progress.remaining.toLocaleString()}</span><span>Not scanned yet</span></div>
                  : <div className="rcn-tile warn"><span className="rcn-tile-n">{(recount.close_summary?.notFound ?? 0).toLocaleString()}</span><span>Not found — taken out</span></div>}
                <div className="rcn-tile" data-testid="rcn-new-stock"><span className="rcn-tile-n">{progress.new_stock.toLocaleString()}</span><span>New stock — already had a sticker</span></div>
                <div className="rcn-tile" data-testid="rcn-old-stock"><span className="rcn-tile-n">{progress.old_stock.toLocaleString()}</span><span>Old stock — added at this count</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.replaced.toLocaleString()}</span><span>Stickers replaced</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.retired.toLocaleString()}</span><span>Wrong stickers removed</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.refused.toLocaleString()}</span><span>Scans not counted</span></div>
                {progress.shelf_elsewhere > 0 && (
                  <div className="rcn-tile warn" data-testid="rcn-shelf-elsewhere-n"><span className="rcn-tile-n">{progress.shelf_elsewhere.toLocaleString()}</span><span>Counted at one location, shelf on file at another — check the “Pairs counted” list</span></div>
                )}
              </div>
            </section>
            <section className="card" aria-label="By location">
              <div className="rcn-pair-head">By location</div>
              {progress.sites.length ? (
                <table className="rcn-table">
                  <thead><tr><th>Location</th><th>Pairs</th><th>New stock</th><th>Old stock</th></tr></thead>
                  <tbody>{progress.sites.map((x) => <tr key={x.site || 'none'}><td>{siteName(x.site)}</td><td>{x.pairs.toLocaleString()}</td><td>{x.new_stock.toLocaleString()}</td><td>{x.old_stock.toLocaleString()}</td></tr>)}</tbody>
                </table>
              ) : <p className="muted sm">Nothing counted yet.</p>}
            </section>
            <section className="card" aria-label="By person">
              <div className="rcn-pair-head">By person</div>
              {progress.people.length ? (<>
                <table className="rcn-table">
                  <thead><tr><th>Who</th><th>Pairs</th><th>Added (no sticker)</th><th>Checked by eye</th><th>Last scan</th></tr></thead>
                  <tbody>{progress.people.map((p) => {
                    // A sign to look at, never a block: a torn label or a weak scanner makes honest eye checks.
                    const share = p.pairs ? (p.eye_checks || 0) / p.pairs : 0; const high = p.pairs >= 20 && share > 0.15;
                    return <tr key={p.who}><td>{p.who}</td><td>{p.pairs}</td><td>{p.old_stock}</td>
                      <td data-testid="rcn-eye-share" style={high ? { color: '#e0a878', fontWeight: 700 } : undefined}>{p.eye_checks || 0}{p.pairs ? ` (${Math.round(share * 100)}%)` : ''}{high ? ' ⚠' : ''}</td><td>{when(p.last_at)}</td></tr>;
                  })}</tbody>
                </table>
                <p className="muted sm">“Checked by eye” means the pair was counted without a matching barcode. Review a counter whose share is more than 15%.</p>
              </>) : <p className="muted sm">Nobody has scanned yet.</p>}
            </section>
            {admin && progress.people.length > 0 && <MoveSite recount={recount} people={progress.people} onDone={load} onSignOut={onSignOut} />}
            {admin && open && progress.people.length > 0 && <FixSizes recount={recount} people={progress.people} onDone={load} onSignOut={onSignOut} onRefused={setFixRefused} />}
            <section className="card" aria-label="Lists">
              <div className="rcn-pair-head">Lists (CSV)</div>
              <div className="rcn-actions">
                {open
                  ? <button type="button" className="btn ghost" onClick={() => download('remaining', 'not-scanned')}>Not scanned yet</button>
                  : <button type="button" className="btn ghost" onClick={() => download('not_found', 'not-found')}>Not found — taken out</button>}
                <button type="button" className="btn ghost" onClick={() => download('counted', 'counted')}>Pairs counted</button>
                <button type="button" className="btn ghost" onClick={() => download('sites', 'by-location')}>Pairs per location</button>
                <button type="button" className="btn ghost" onClick={() => download('changes', 'sticker-changes')}>Sticker changes</button>
                <button type="button" className="btn ghost" onClick={() => download('refused', 'not-counted')}>Scans not counted</button>
              </div>
            </section>
          </>
        )}

        {cur === 'close' && admin && data && (
          <CloseTab recount={recount} progress={progress} closing={data?.closing || null} onDone={load} onSignOut={onSignOut} onDownload={download} />
        )}
      </div>

      {/* Not before the page knows whether a count is open: a guide for the wrong state is worse than none. */}
      {data && (
        <HelpGuide help={recountHelpFor(admin)} helpKey={recountHelpKey({ tab: cur, open, site, stage, heldBox, noBoxNext, noBoxPair, asideOpen: (progress?.aside?.length || 0) > 0, last: flash?.help || '' })}
          closeSignal={tourClose} onScanWhileOpen={(ended) => scanWhileGuide(ended === true)}
          onOpenChange={(on) => { tourOpenRef.current = on; if (on) inputRef.current?.blur(); else setScanSeq((x) => x + 1); }} />
      )}
    </div>
  );
}

// Admin only: somebody counted with the wrong location picked. Their pairs at A (all of them,
// or only between two EST times) go to B. Not a scan path: these are ordinary form fields.
function MoveSite({ recount, people, onDone, onSignOut }) {
  const siteList = useInboundSites();
  const [f, setF] = useState({ username: '', from: '', to: '', since: '', until: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);   // { kind, text }
  // The pairs that person counted at that location, to tick one by one (2026-12-17: the time
  // window is a whole minute wide; in the rehearsal it moved 3 pairs where 2 were meant).
  const [rows, setRows] = useState(null);   // null = not loaded | [] | [{ vin, sku, size, name, result, created_at }]
  const [picked, setPicked] = useState(() => new Set());
  const [showWindow, setShowWindow] = useState(false);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const who = people.find((p) => p.username === f.username);
  const ready = f.username && f.from && f.to && f.from !== f.to;
  async function loadRows() {
    if (!f.username || !f.from) { setRows(null); setPicked(new Set()); return; }
    try { const r = await api.recountReport('person_site', recount.id, { username: f.username, site: f.from }); setRows(r.rows || []); setPicked(new Set()); }
    catch (e) { if (e.unauthorized) onSignOut(); else setNote({ kind: 'err', text: e.message }); }
  }
  useEffect(() => { loadRows(); }, [f.username, f.from, recount.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (vin) => setPicked((v) => { const n = new Set(v); n.has(vin) ? n.delete(vin) : n.add(vin); return n; });
  const allOn = rows && rows.length > 0 && picked.size === rows.length;
  async function send(body, sentence) {
    if (!window.confirm(sentence)) return;
    setBusy(true); setNote(null);
    try {
      const r = await api.recountAction('move_site', { id: recount.id, username: f.username, from: f.from, to: f.to, ...body });
      setNote({ kind: r.moved.scans ? 'ok' : 'warn', text: r.moved.scans
        ? `Moved ${r.moved.pairs} pair${r.moved.pairs === 1 ? '' : 's'} (${r.moved.scans} scan${r.moved.scans === 1 ? '' : 's'}) to ${siteName(f.to)}.`
        : 'Nothing matched: that person has no scans at that location in that time.' });
      await onDone(); await loadRows();
    } catch (e) { if (e.unauthorized) onSignOut(); else setNote({ kind: 'err', text: e.message }); }
    finally { setBusy(false); }
  }
  const movePicked = () => send({ vins: [...picked] },
    `Move the ${picked.size} ticked pair${picked.size === 1 ? '' : 's'} ${who?.who || f.username} counted at ${siteName(f.from)} to ${siteName(f.to)}?`);
  const moveWindow = () => {
    const window_ = f.since || f.until ? ` between ${f.since.replace('T', ' ') || 'the start'} and ${f.until.replace('T', ' ') || 'now'} EST` : '';
    return send({ since: f.since || undefined, until: f.until || undefined },
      `Move EVERY pair ${who?.who || f.username} counted at ${siteName(f.from)}${window_} to ${siteName(f.to)}?`);
  };
  const sites = siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>);
  return (
    <section className="card" aria-label="Correct a location">
      <div className="rcn-pair-head">Correct a location</div>
      <p className="muted sm">Somebody counted with the wrong location picked? Pick who and where, tick the pairs that are filed wrong, and move them to the right location.</p>
      <div className="rcn-move">
        <label className="rcn-field">Who counted
          <select value={f.username} onChange={set('username')} aria-label="Who counted"><option value="">Pick a person…</option>{people.filter((p) => p.username).map((p) => <option key={p.username} value={p.username}>{p.who}</option>)}</select>
        </label>
        <label className="rcn-field">Counted at (wrong)
          <select value={f.from} onChange={set('from')} aria-label="Counted at"><option value="">Pick…</option>{sites}</select>
        </label>
        <label className="rcn-field">Move to (right)
          <select value={f.to} onChange={set('to')} aria-label="Move to"><option value="">Pick…</option>{sites}</select>
        </label>
      </div>
      {rows && (
        <div className="rcn-move-list" data-testid="rcn-move-list">
          {rows.length === 0 ? <p className="muted sm">{who?.who || 'That person'} has no pairs counted at {siteName(f.from)}.</p> : (
            <>
              <label className="rcn-move-row rcn-move-row--head">
                <input type="checkbox" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(rows.map((r) => r.vin)))} aria-label="Tick every pair" />
                <span><b>{rows.length}</b> pair{rows.length === 1 ? '' : 's'} counted at {siteName(f.from)} by {who?.who || f.username} · <b>{picked.size}</b> ticked</span>
              </label>
              {rows.map((r) => (
                <label className="rcn-move-row" key={r.vin}>
                  <input type="checkbox" checked={picked.has(r.vin)} onChange={() => toggle(r.vin)} aria-label={`Tick ${r.vin}`} />
                  <span className="rcn-vin">{r.vin}</span>
                  <span className="rcn-move-shoe">{r.name || r.sku || '—'}{r.size ? ` · size ${r.size}` : ''}{r.result === 'new_sticker' ? ' · added at this count' : ''}</span>
                  <span className="muted sm">{estTime(r.created_at)}</span>
                </label>
              ))}
            </>
          )}
        </div>
      )}
      <div className="rcn-actions">
        <button type="button" className="btn primary" disabled={busy || !ready || !picked.size} onClick={movePicked} data-testid="rcn-move-picked">
          {busy ? 'Moving…' : `Move ticked pairs (${picked.size})`}
        </button>
      </div>
      <p className="muted sm rcn-move-alt">
        <button type="button" className="linklike" style={{ textDecoration: 'underline' }} onClick={() => setShowWindow((v) => !v)} data-testid="rcn-move-window">{showWindow ? 'Hide the time window' : 'Or move everything they counted there, or in a time window'}</button>
      </p>
      {showWindow && (
        <>
          <div className="rcn-move">
            <label className="rcn-field">From (EST, optional)
              <input type="datetime-local" value={f.since} onChange={set('since')} aria-label="From time" />
            </label>
            <label className="rcn-field">To (EST, optional)
              <input type="datetime-local" value={f.until} onChange={set('until')} aria-label="To time" />
            </label>
          </div>
          <p className="muted sm">The times go to the minute, and “To” includes that whole minute. A minute can hold many scans, so tick pairs above when only some are wrong. Leave both empty to move everything.</p>
          <div className="rcn-actions">
            <button type="button" className="btn ghost" disabled={busy || !ready} onClick={moveWindow}>{busy ? 'Moving…' : 'Move these pairs'}</button>
          </div>
        </>
      )}
      {note && <div className={`rcn-flash rcn-flash--${note.kind}`} role="status">{note.text}</div>}
    </section>
  );
}

// Admin only (owner, 2026-12-31): pick a counter, browse the pairs they counted, and correct
// the SIZE on our record - the same correction as the counter's own "Wrong size?", for any
// counter's pair. The list reads the record as it is NOW, newest first, 300 at most: search to
// narrow it. The pair stays counted, at the same location, under the same sticker.
// And the SHOE (owner, 2026-12-31: "let admin fix the sku of any counted pair"): "Change the shoe"
// is the counter's own "Wrong shoe?" for any counter's pair - the style code is looked up and
// shown before it is saved (`edit.kind === 'shoe'`).
function FixSizes({ recount, people, onDone, onSignOut, onRefused = () => {} }) {
  const [username, setUsername] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);       // null = nobody picked | [{ vin, sku, size, name, status, site, created_at, checked_by, listed }]
  const [edit, setEdit] = useState(null);       // { vin, from, rev, size, busy, error } | { kind: 'shoe', vin, from (style code), rev, sku, found, busy, error }
  const [note, setNote] = useState(null);       // { kind, text }
  const [stale, setStale] = useState(false);    // the list on screen answers an OLDER counter / search: hidden until the new one is read
  const who = people.find((p) => p.username === username);
  const seq = useRef(0);
  async function loadRows() {
    const mine = ++seq.current;
    if (!username) { setRows(null); setStale(false); return; }
    try {
      const r = await api.recountReport('person_pairs', recount.id, { username, ...(q.trim() ? { q: q.trim() } : {}) });
      if (mine === seq.current) { setRows(r.rows || []); setStale(false); }
      return true;
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return false; }
      // Never leave another counter's (or another search's) pairs on screen under this one.
      if (mine === seq.current) { setRows(null); setStale(false); setEdit(null); setNote({ kind: 'err', text: `${e.message || 'The list could not be read.'} Pick the counter again to retry.` }); }
    }
  }
  // A new counter or search: the old rows go at once (and an open size form with them), so a
  // size can never be saved on a pair that is shown under the wrong counter.
  useEffect(() => { setStale(true); setEdit(null); const t = setTimeout(loadRows, q ? 300 : 0); return () => clearTimeout(t); }, [username, q, recount.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Change the shoe": the typed style code is looked up first; a code nobody knows is not saved.
  async function findShoe() {
    const f = edit;
    if (!f || f.kind !== 'shoe' || f.busy) return;
    const sku = String(f.sku || '').trim().toUpperCase();
    if (!sku) { setEdit({ ...f, error: 'Type the style code of the shoe that is in the box.' }); return; }
    setEdit({ ...f, busy: true, error: '', found: null });
    const unknown = `We do not know the style code “${sku}”. Check the spelling. Nothing was changed.`;
    try {
      const p = (await api.searchSku(sku)).product;
      setEdit(p?.name ? { ...f, busy: false, error: '', found: { sku: p.sku || sku, name: p.name, image: p.image || '', gender: p.gender || '', colorway: p.colorway || '' } } : { ...f, busy: false, found: null, error: unknown });
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      setEdit({ ...f, busy: false, found: null, error: e.status === 404 ? unknown : (e.message || 'The shoe could not be looked up. Try again.') });
    }
  }
  async function save() {
    const f = edit;
    if (!f || f.busy) return;
    const shoe = f.kind === 'shoe';
    if (shoe && !f.found) return findShoe();
    if (!shoe && !String(f.size || '').trim()) { setEdit({ ...f, error: 'Type the size that is printed on the box label.' }); return; }
    setEdit({ ...f, busy: true, error: '' }); onRefused('');
    try {
      // A connection that never answers must not lock the card for good: after 30 seconds the form
      // is free again and the list is read again, so the admin sees whether the size was saved.
      let timer;
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { timedOut: true })), 30_000); });
      const r = await Promise.race([shoe
        ? api.recountScan('shoe_fix', { vin: f.vin, sku: f.found.sku, name: f.found.name, image: f.found.image, gender: f.found.gender, colorway: f.found.colorway, from: f.from, rev: f.rev, recountId: recount.id })
        : api.recountScan('size_fix', { vin: f.vin, size: f.size, from: f.from, rev: f.rev, recountId: recount.id }), late]).finally(() => clearTimeout(timer));
      setEdit(null);
      setNote(shoe ? { kind: 'ok', text: `The shoe of ${r.vin} is corrected: it was ${r.from || 'blank'}, and it is now ${r.to} (${r.name}). The pair stays counted, and its size is not changed.${r.listed ? ' This pair was listed under the old style code. It is no longer marked as listed, so it must be listed again.' : ''}` }
        : { kind: 'ok', text: `The size of ${r.vin} is corrected: it was ${r.from || 'blank'}, and it is now ${r.to}. The pair stays counted.${r.listed ? ' This pair is listed under the old size, so the listing must be corrected too.' : ''}` });
      await onDone(); await loadRows();
    } catch (e) {
      if (e.unauthorized) { onSignOut(); return; }
      if (e.timedOut || e.data?.changed) {
        // The record may not be what the list shows any more: the form closes, the old rows are
        // hidden, and only after the list is read again is the admin told what to do.
        setEdit(null); setStale(true);
        await onDone();
        if (await loadRows()) setNote({ kind: 'err', text: e.timedOut
          ? `The save for ${f.vin} did not answer within 30 seconds. The list was read again: check the ${shoe ? 'shoe' : 'size'} of this pair before you save again.`
          : e.message });
        return;
      }
      setEdit({ ...f, busy: false, error: e.message || `The ${shoe ? 'shoe' : 'size'} was not changed. Try again.` });
      // The count may have been closed meanwhile: read it again, and this card goes with it.
      // Only THAT refusal (the count is over) is handed to the page, which shows it when the card
      // is gone. Any other refusal stays in this form, with the count still open.
      if (e.data?.noCount) onRefused(`The ${shoe ? 'shoe' : 'size'} was not changed. ${e.message || 'The count is not open any more.'}`);
      await onDone();
    }
  }
  return (
    <section className="card" aria-label="Correct a counter's sizes" data-testid="rcn-fix-sizes">
      <div className="rcn-pair-head">Correct a counter’s pairs</div>
      <p className="muted sm">A counter recorded a pair under the wrong size or the wrong shoe? Pick the counter and find the pair. To correct the size, type the size that is printed on its box label. To correct the shoe, type the style code of the shoe that is in the box. The pair stays counted, at the same location and under the same sticker.</p>
      <div className="rcn-move">
        <label className="rcn-field">Who counted
          <select value={username} onChange={(e) => { setUsername(e.target.value); setEdit(null); setNote(null); }} aria-label="Counter" disabled={!!edit?.busy}><option value="">Pick a person…</option>{people.filter((p) => p.username).map((p) => <option key={p.username} value={p.username}>{p.who}</option>)}</select>
        </label>
        <label className="rcn-field">Find a pair
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sticker, style code or name" aria-label="Find a pair" disabled={!username || !!edit?.busy} />
        </label>
      </div>
      {note && <div className={`rcn-flash rcn-flash--${note.kind}`} role="status">{note.text}</div>}
      {username && stale && <p className="muted sm" role="status">Reading the pairs…</p>}
      {rows && !stale && (
        <div className="rcn-move-list" data-testid="rcn-fix-list">
          {rows.length === 0 ? <p className="muted sm" style={{ padding: '10px 12px' }}>{q.trim() ? `No pair counted by ${who?.who || username} matches “${q.trim()}”.` : `${who?.who || 'That person'} has not counted a pair yet.`}</p> : (
            <>
              <div className="rcn-move-row rcn-move-row--head" style={{ cursor: 'default' }}>
                <span><b>{rows.length}</b> pair{rows.length === 1 ? '' : 's'} counted by {who?.who || username}, newest first{rows.length === 300 ? '. Only the newest 300 are shown: use Find a pair to see an older one.' : '.'}</span>
              </div>
              {rows.map((r) => (
                <div className="rcn-fix-row" key={r.vin} data-testid="rcn-fix-row">
                  <span className="rcn-vin">{r.vin}</span>
                  <span className="rcn-move-shoe">{r.name || r.sku || '—'}{r.sku && r.name ? ` · ${r.sku}` : ''} · <b>size {r.size || '—'}</b>{r.checked_by === 'eye' ? ' · checked by eye' : ''}{r.result === 'new_sticker' ? ' · added at this count' : ''}{r.listed ? ' · listed' : ''}</span>
                  <span className="muted sm">{r.site ? `${siteName(r.site)} · ` : ''}{estTime(r.created_at)} EST</span>
                  {edit?.vin !== r.vin && (
                    <span className="rcn-fix-btns">
                      <button type="button" className="btn ghost sm" onClick={() => { setEdit({ vin: r.vin, from: r.size || '', rev: r.rev || '', size: '', busy: false, error: '' }); setNote(null); }} data-testid="rcn-fix-open">Change the size</button>
                      <button type="button" className="btn ghost sm" onClick={() => { setEdit({ kind: 'shoe', vin: r.vin, from: r.sku || '', rev: r.rev || '', sku: '', found: null, busy: false, error: '' }); setNote(null); }} data-testid="rcn-fix-shoe-open">Change the shoe</button>
                    </span>
                  )}
                  {edit?.vin === r.vin && edit.kind === 'shoe' && (
                    <form className="rcn-sizefix rcn-fix-form" onSubmit={(e) => { e.preventDefault(); save(); }} data-testid="rcn-fix-shoe-form">
                      <span className="muted sm">Type the style code of the shoe that is in the box of {r.vin}. Our record says {r.sku || 'no style code'} now. The size is not changed.</span>
                      <input autoFocus disabled={edit.busy} value={edit.sku} maxLength={40} autoCapitalize="characters" autoCorrect="off" placeholder="For example: DD1391-100" aria-label="The style code of the shoe"
                        onChange={(e) => setEdit({ ...edit, sku: e.target.value, found: null, error: '' })} data-testid="rcn-fix-shoe-input" />
                      {edit.found && (
                        <div className="rcn-shoefix-found" data-testid="rcn-fix-shoe-found">
                          {edit.found.image && <img src={edit.found.image} alt="" />}
                          <span>We found this shoe: <b>{edit.found.name}</b> · {edit.found.sku}. If the pair is this shoe, save it.</span>
                        </div>
                      )}
                      {edit.error && <span className="rcn-site-err" role="alert">{edit.error}</span>}
                      <div className="rcn-actions">
                        <button type="submit" className="btn primary sm" disabled={edit.busy} data-testid="rcn-fix-shoe-save">{edit.busy ? (edit.found ? 'Saving…' : 'Looking…') : edit.found ? 'It is this shoe. Save it.' : 'Find the shoe'}</button>
                        <button type="button" className="btn ghost sm" disabled={edit.busy} onClick={() => setEdit(null)}>Cancel</button>
                      </div>
                    </form>
                  )}
                  {edit?.vin === r.vin && edit.kind !== 'shoe' && (
                    <form className="rcn-sizefix rcn-fix-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
                      <span className="muted sm">Type the size that is printed on the box label of {r.vin}. Our record says {r.size || 'no size'} now.</span>
                      <input autoFocus value={edit.size} maxLength={8} inputMode="decimal" placeholder="For example: 12" aria-label="The size on the box label"
                        onChange={(e) => setEdit({ ...edit, size: e.target.value, error: '' })} data-testid="rcn-fix-input" />
                      {edit.error && <span className="rcn-site-err" role="alert">{edit.error}</span>}
                      <div className="rcn-actions">
                        <button type="submit" className="btn primary sm" disabled={edit.busy} data-testid="rcn-fix-save">{edit.busy ? 'Saving…' : 'Save the size'}</button>
                        <button type="button" className="btn ghost sm" disabled={edit.busy} onClick={() => setEdit(null)}>Cancel</button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}

// Admin only: start a count, close it (the one step that takes pairs out of stock), undo a close.
function CloseTab({ recount, progress, closing, onDone, onSignOut, onDownload }) {
  const siteList = useInboundSites();
  const [name, setName] = useState('Year-end 2026');
  const [word, setWord] = useState('');
  const [num, setNum] = useState('');
  const [undone, setUndone] = useState(null);   // what the last Undo did: { restored, shelfLost, skippedCount, skipped }
  const [dword, setDword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const open = recount?.status === 'open';
  const sum = recount?.close_summary;

  async function act(action, body) {
    setBusy(true); setErr(''); setMsg('');
    try { const r = await api.recountAction(action, body); await onDone(); return r; }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); await onDone(); return null; }
    finally { setBusy(false); }
  }

  // What the last Undo or Discard did, when some pairs did not simply go back.
  const undoneCard = undone && (undone.skippedCount > 0 || undone.shelfLost > 0) && (
        <section className="card" aria-label="What the undo did" data-testid="rcn-undone">
          <div className="rcn-pair-head">{undone.discarded ? 'The discard' : 'The undo'} put back {undone.restored.toLocaleString()} pairs</div>
          {undone.shelfLost > 0 && <p className="rcn-note">{undone.shelfLost.toLocaleString()} of them came back without the old shelf they had on file (it was removed, or handed to another location). They are In Stock.</p>}
          {undone.skippedCount > 0 && (
            <>
              <p className="rcn-note rcn-note--warn"><b>{undone.skippedCount.toLocaleString()} {undone.skippedCount === 1 ? 'pair was' : 'pairs were'} NOT put back</b>, because {undone.skippedCount === 1 ? 'it' : 'they'} changed after the close. {undone.skippedCount === 1 ? 'It is as it is' : 'They are as they are'} now:</p>
              <ul className="rcn-skipped">
                {undone.skipped.map((s) => <li key={s.vin}><b>{s.vin}</b> · {s.sku || '—'} · {s.size || '—'} · now {s.status === 'removed' ? 'removed from the system' : statusLabel(s.status)}</li>)}
              </ul>
              {undone.skippedCount > undone.skipped.length && <p className="muted sm">Showing the first {undone.skipped.length}. The not-found list (CSV) has every one: the rows with no “Put back” time.</p>}
            </>
          )}
        </section>
      );
  // Throw the count away (open or closed): for a test count, or one made by mistake.
  const discardCard = recount && ['open', 'closed'].includes(recount.status) && (
    <section className="card" aria-label="Discard this count" data-testid="rcn-discard">
      <div className="rcn-pair-head">Discard “{recount.name}”</div>
      <p className="muted sm">
        For a test count, or one started or closed by mistake. Discarding throws this count away:
        {recount.status === 'closed' ? ' every pair it took out goes back to what it was, and' : ''} its counted marks are cleared, so the next count starts from zero.
        The count also comes off each pair’s history, and each counted pair’s location goes back to what it was before. Pairs and stickers added during this count are kept. This cannot be undone.
      </p>
      <label className="rcn-field">Type DISCARD to confirm
        <input value={dword} autoCapitalize="characters" onChange={(e) => setDword(e.target.value)} placeholder="DISCARD" data-testid="rcn-discard-word" />
      </label>
      <div className="rcn-actions">
        <button type="button" className="btn danger" disabled={busy || dword.trim().toUpperCase() !== 'DISCARD'}
          onClick={async () => {
            const r = await act('discard', { id: recount.id, confirm: dword });
            if (r) {
              setDword(''); setWord(''); setNum(''); setUndone({ ...r, discarded: true });
              setMsg(r.wasClosed
                ? `The count was discarded. ${r.restored.toLocaleString()} pairs were put back, each with the status it had.`
                : `The count was discarded. ${r.cleared.toLocaleString()} counted marks were cleared.`);
            }
          }}>{busy ? 'Discarding…' : 'Discard this count'}</button>
      </div>
    </section>
  );

  if (!open) {
    return (
      <>
        {undoneCard}
        {sum && (
          <section className="card" aria-label="Result">
            <div className="rcn-pair-head">{recount.name} · closed {when(recount.closed_at)} by {recount.closed_by || '—'}</div>
            <div className="rcn-tiles">
              <div className="rcn-tile ok"><span className="rcn-tile-n">{sum.counted.toLocaleString()}</span><span>Pairs counted</span></div>
              <div className="rcn-tile warn"><span className="rcn-tile-n">{sum.notFound.toLocaleString()}</span><span>Not found — taken out</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.countedCost)}</span><span>Cost of counted pairs ({sum.countedNoCost.toLocaleString()} have no cost)</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.notFoundCost)}</span><span>Cost of pairs not found ({sum.notFoundNoCost.toLocaleString()} have no cost)</span></div>
            </div>
            <p className="muted sm">Pairs not found are now <b>Probably Sold</b>. A pair that turns up later goes back into stock when it is scanned on Rescale Stock.</p>
            <div className="rcn-actions">
              <button type="button" className="btn ghost" onClick={() => onDownload('not_found', 'not-found')}>Download the not-found list</button>
              <button type="button" className="btn danger" disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Open “${recount.name}” again? Every pair it took out goes back to what it was, unless it has changed since.`)) return;
                  const r = await act('reopen', { id: recount.id });
                  if (r) { setUndone(r); setMsg(`Open again. ${r.restored.toLocaleString()} pairs were put back, each with the status it had.`); }
                }}>Undo the close</button>
            </div>
          </section>
        )}
        {discardCard}
        <section className="card" aria-label="Start a count">
          <div className="rcn-pair-head">Start a count</div>
          <p className="muted sm">Starting does not change any stock. It opens the Count tab for the warehouse. Start it on the morning of the count: pairs received after the start are never taken out by the close.</p>
          <label className="rcn-field">Name
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="rcn-actions">
            <button type="button" className="btn primary" disabled={busy || !name.trim()} onClick={() => act('start', { name })}>Start the count</button>
          </div>
        </section>
        <Toast kind={err ? 'err' : 'ok'} text={err || msg} at={err || msg} onClose={() => { setErr(''); setMsg(''); }} testid="rcn-admin-toast" />
      </>
    );
  }

  // The same rule the server enforces (closeCheck): the screen only shows it.
  const chk = closeCheck(progress);
  const pct = Math.floor(chk.share * 100);
  const numOk = !chk.needNumber || num.replace(/[^\d]/g, '') === String(progress.remaining);
  const siteWords = (k) => (k ? (siteList.find((x) => x.key === k)?.label || k) : 'No location on record');
  return (
    <>
      {undoneCard}
      <section className="card rcn-pair--warn" aria-label="Close the count">
        <div className="rcn-pair-head">Close “{recount.name}”</div>
        <div className="rcn-tiles">
          <div className="rcn-tile ok"><span className="rcn-tile-n">{progress.counted.toLocaleString()}</span><span>Pairs counted</span></div>
          <div className="rcn-tile warn"><span className="rcn-tile-n">{progress.remaining.toLocaleString()}</span><span>Not scanned — closing takes these out</span></div>
          <div className="rcn-tile"><span className="rcn-tile-n">{progress.sites.filter((x) => x.site).length} / {siteList.length}</span><span>Locations with a scan</span></div>
        </div>
        <p className="rcn-note" data-testid="rcn-close-share"><b>{pct}% counted</b> — {progress.counted.toLocaleString()} of {(progress.counted + progress.remaining).toLocaleString()} pairs.</p>
        <p className="rcn-note">Closing marks every pair that nobody scanned as <b>Probably Sold</b>. <b>Undo is there if you close too early</b>, but check the Progress tab first. Sold, shipped and pre-sold pairs are not touched. Close only when every location is done.</p>
        {closing && progress.remaining > 0 && (
          <div className="rcn-preview" data-testid="rcn-close-preview">
            <div>
              <div className="rcn-preview-head">What closing takes out, by status</div>
              {/* Two stored keys read "In Stock" (statuses.md): one line per NAME, never two alike. */}
              <ul>{Object.entries(closing.byStatus.reduce((m, r) => { const k = statusLabel(r.status); m[k] = (m[k] || 0) + Number(r.n || 0); return m; }, {}))
                .sort((a, b) => b[1] - a[1]).map(([label, n]) => <li key={label}><span>{label}</span><b>{n.toLocaleString()}</b></li>)}</ul>
            </div>
            <div>
              <div className="rcn-preview-head">…and by location on record</div>
              <ul>{closing.bySite.map((r) => <li key={r.site || '~'}><span>{siteWords(r.site)}</span><b>{r.n.toLocaleString()}</b></li>)}</ul>
            </div>
          </div>
        )}
        <div className="rcn-actions">
          <button type="button" className="btn ghost" onClick={() => onDownload('remaining', 'not-scanned')}>Download the not-scanned list first</button>
        </div>
        {chk.blocked ? (
          <p className="rcn-note rcn-note--warn" role="alert" data-testid="rcn-close-blocked"><b>This count cannot be closed.</b> {chk.blocked}</p>
        ) : (
          <>
            {chk.needNumber && (
              <>
                <p className="rcn-note rcn-note--warn" role="alert" data-testid="rcn-close-low">
                  <b>Only {pct}% of the pairs have been counted.</b> Closing now takes <b>{progress.remaining.toLocaleString()}</b> pairs out of stock. If that is not what you mean, do not close.
                </p>
                <label className="rcn-field">Type the number of pairs that will be taken out ({progress.remaining.toLocaleString()})
                  <input value={num} inputMode="numeric" onChange={(e) => setNum(e.target.value)} placeholder={String(progress.remaining)} data-testid="rcn-close-number" />
                </label>
              </>
            )}
            <label className="rcn-field">Type CLOSE to confirm
              <input value={word} autoCapitalize="characters" onChange={(e) => setWord(e.target.value)} placeholder="CLOSE" />
            </label>
            <div className="rcn-actions">
              <button type="button" className="btn danger" disabled={busy || word.trim().toUpperCase() !== 'CLOSE' || !numOk}
                onClick={async () => {
                  const r = await act('close', { id: recount.id, confirm: word, expectNotFound: progress.remaining, confirmNumber: num });
                  if (r) { setWord(''); setNum(''); setUndone(null); setMsg('The count is closed.'); }
                }}>
                {busy ? 'Closing…' : `Close the count — take ${progress.remaining.toLocaleString()} pairs out of stock`}
              </button>
            </div>
          </>
        )}
      </section>
      {discardCard}
      <Toast kind={err ? 'err' : 'ok'} text={err || msg} at={err || msg} onClose={() => { setErr(''); setMsg(''); }} testid="rcn-admin-toast" />
    </>
  );
}
