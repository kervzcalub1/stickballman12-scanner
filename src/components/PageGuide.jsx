// THE "?" ON EVERY PAGE (owner, 2026-12-25): the Recount page's guided tour, made shared. A
// round button fixed on the right, above the advisor robot. It is blue / amber / red with the
// situation the page is in; pressing it opens a tour of what the screen shows RIGHT NOW: one
// part is lit, the rest is dimmed, and a card says what that part is and what to do there
// (Back / Next, "2 of 5"). "Every situation" opens the full list.
//
// A page gives it three things, all pure (src/lib/help/<page>.js):
//   help     { key: { tone, title, why, steps, tip? } }
//   helpKey  the key for what the screen shows now (the page works it out from its own state)
//   tour     (key) => [{ sel, hl, title, points }]   - a step whose `sel` is not on the screen
//            is skipped, so the tour never explains a button this person does not have.
// `name` is the page's name on the card. `fallback` is the key used for an unknown key.
// `onScanWhileOpen` is for scanning pages (a scan gun is a keyboard): see Recount.jsx. The
// Recount page keeps its own copy of this component until after the count (2026-12-30/31).
import React, { useEffect, useRef, useState } from 'react';

const find = (sel) => { try { return [...document.querySelectorAll(sel)].find((el) => el.offsetParent !== null || el.getClientRects().length) || null; } catch { return null; } };

export function PageGuide({ name, help, helpKey, tour, fallback = 'ready', closeSignal = 0, onOpenChange, onScanWhileOpen }) {
  const [open, setOpenState] = useState(false);
  const setOpen = (on) => { setOpenState(on); onOpenChange?.(on); };
  // The screen changed under the guide: it closes. It is never left explaining a screen that is gone.
  useEffect(() => { if (open) setOpen(false); }, [helpKey, closeSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  // WHILE THE GUIDE IS OPEN THE PAGE UNDER IT TAKES NO KEYS AND NO FOCUS (Codex QA, 2026-12-25).
  // The page is dimmed and cannot be clicked, so a key that reached it would act on something
  // the person cannot see. Escape closes the guide. Keys inside the guide work (Tab between
  // its buttons, Enter / Space on them). Any other key is stopped - on a scanning page it is
  // handed to `onScanWhileOpen`, which closes the guide and says the scan was not taken.
  const [list, setList] = useState(false);        // "every situation"
  const cardRef = useRef(null);
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const inside = (el) => !!rootRef.current && !!el && rootRef.current.contains(el);
    const focusCard = () => (rootRef.current?.querySelector('[role="dialog"]') || cardRef.current)?.focus({ preventScroll: true });
    const onKey = (e) => {
      // Escape is the guide's own: it closes the guide and goes no further (a dialog or a
      // field of the page must not also act on it).
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
      // Browser shortcuts (Ctrl / Cmd / Alt + key: copy, reload, zoom, back) are left alone.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typed = e.key.length === 1 || e.key === 'Enter';
      if (onScanWhileOpen && typed && !(inside(e.target) && e.target.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' '))) {
        e.preventDefault(); e.stopPropagation(); onScanWhileOpen(false); if (e.key === 'Enter') onScanWhileOpen(true); return;
      }
      if (!inside(e.target)) { e.preventDefault(); e.stopPropagation(); focusCard(); }
    };
    const onFocus = (e) => { if (!inside(e.target)) focusCard(); };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus, true);
    const t = setTimeout(focusCard, 60);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey, true); document.removeEventListener('focusin', onFocus, true); };
  }, [open, list]); // eslint-disable-line react-hooks/exhaustive-deps
  const [other, setOther] = useState('');
  const [n, setN] = useState(0);
  const [rect, setRect] = useState(null);
  const [steps, setSteps] = useState([]);
  const [openKey, setOpenKey] = useState('');      // the situation the open tour was built for
  const key = help[helpKey] ? helpKey : fallback;
  const h = help[key];
  const start = () => {
    const here = (tour(key) || []).filter((st) => find(st.sel));
    // No part of this situation is on the screen: one card with the whole text, nothing lit.
    setSteps(here.length ? here.map((st) => ({ title: h.title, ...st })) : [{ sel: null, hl: '', title: h.title, points: [h.why, ...h.steps, ...(h.tip ? [h.tip] : [])] }]);
    setN(0); setList(false); setOther(''); setOpenKey(key); setOpen(true);
  };
  // Never one frame of an old tour over a new situation: the steps count only for their own key.
  const live = open && openKey === key;
  const step = live ? steps[n] || null : null;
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
  if (!h) return null;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  // The card sits away from the lit part: at the top when that part is in the lower half.
  const atTop = !!rect && rect.y + rect.h / 2 > vh * 0.5;
  // The light never runs off the screen (a wide table would otherwise light nothing visible).
  const spot = rect ? (() => {
    const x = Math.max(4, rect.x - 6); const y = Math.max(4, rect.y - 6);
    return { left: x, top: y, width: Math.max(24, Math.min(rect.x + rect.w + 6, vw - 4) - x), height: Math.max(24, Math.min(rect.y + rect.h + 6, vh - 4) - y) };
  })() : null;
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
      <button type="button" className={`rcn-help-fab rcn-help-fab--${h.tone}`} aria-label="Guide for this screen" data-testid="page-guide" data-help={key} onClick={start}>?</button>
      <div ref={rootRef}>
      {live && !list && step && (
        <div className="rcn-tour" data-testid="page-guide-tour">
          <div className="rcn-tour-catch" onClick={() => setOpen(false)} />
          {spot && <div className="rcn-tour-spot" data-testid="page-guide-spot" style={spot} />}
          {!spot && <div className="rcn-tour-dim" />}
          <div ref={cardRef} tabIndex={-1} className={`rcn-tour-card${atTop ? ' at-top' : ''}`} role="dialog" aria-modal="true" aria-label="Guide">
            <div className="rcn-tour-head">
              <span className={`rcn-tour-ico rcn-tour-ico--${h.tone}`} aria-hidden="true">?</span>
              <span className="rcn-tour-titles"><b data-testid="page-guide-title">{step.title}</b><small>{name} · {n + 1} of {steps.length}</small></span>
              <button type="button" className="rcn-tour-x" aria-label="Close the guide" data-testid="page-guide-close" onClick={() => setOpen(false)}>✕</button>
            </div>
            <div className="rcn-tour-bar" aria-hidden="true">{steps.map((_, i) => <span key={i} className={i <= n ? 'on' : ''} />)}</div>
            {step.hl && <div className="rcn-tour-hl" data-testid="page-guide-hl">Highlighted: {step.hl}</div>}
            <ol className="rcn-tour-points">{step.points.map((t) => <li key={t}>{t}</li>)}</ol>
            <div className="rcn-tour-foot">
              <button type="button" className="rcn-tour-back" disabled={n === 0} onClick={() => setN(n - 1)}>‹ Back</button>
              <button type="button" className="rcn-tour-all" data-testid="page-guide-all" onClick={() => setList(true)}>Every situation</button>
              <button type="button" className="rcn-tour-next" data-testid="page-guide-next" onClick={() => (last ? setOpen(false) : setN(n + 1))}>{last ? 'Done' : 'Next ›'}</button>
            </div>
          </div>
        </div>
      )}
      {live && list && (
        <div className="rcn-help-back" onClick={() => setOpen(false)}>
          <div className="rcn-help-sheet" tabIndex={-1} role="dialog" aria-modal="true" aria-label="Every situation" onClick={(e) => e.stopPropagation()}>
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
      </div>
    </>
  );
}
