// Box Labels — replacement box labels for pairs with no original box. Three jobs
// behind ONE scan field, routed by what the code looks like (lib/codes.js):
//   · a VIN            → the pair is already in the system: reprint its box label
//                        (and its VIN sticker, if that one is gone too);
//   · a UPC / a SKU    → old stock that ISN'T in the system yet: mint a real unit
//                        (kind='existing', so it never reaches the PH team) and
//                        print both labels; or
//   · the same lookup, "just the label" → a plain box label, nothing recorded.
//
// The label PDFs are the same ones the No Box queue prints (lib/labelPdf.js) — a
// box label needs a UPC to be scannable, so when the record has none we ask for it
// (staff read it off the tongue label inside the shoe) with a skip that falls back
// to a text-only label.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { commitKeyHolder } from '../lib/commitKey.js';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar, Modal, LabelSheet, StatusPill, CopyText } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useMediaQuery, useInboundSites } from '../hooks.js';
import { inboundSiteLabel, itemSiteLabel } from '../lib/inboundSites.js';
import { isUpcCode, isVinCode, isRollVin, upcDigits, compareSizes, sizeLabel } from '../lib/codes.js';
import { stickerScanMessage } from '../lib/stickerState.js';
import { statusLabel } from '../statuses.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { BOX_LABELS_HELP, boxLabelsHelpKey, boxLabelsTour } from '../lib/help/boxLabels.js';
import UpcCheck from '../components/UpcCheck.jsx';
import { AliasCodeCheck, aliasOnlyCode } from '../components/AliasCodeCheck.jsx';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

export function BoxLabels({ navBack, onHome, onSignOut }) {
  useInboundSites();   // the saved location names
  const [input, setInput] = useState('');
  const [found, setFound] = useState(null);   // { kind:'item'|'product', … }
  // The "pairs we already hold" list, folded by default: scanning the VIN sticker on
  // the pair IS the fast path, so the list is a safety net (a SKU scanned on a pair
  // that has a VIN) rather than the first thing to read past on the way to the size.
  const [showUnits, setShowUnits] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [guideShut, setGuideShut] = useState(0);
  const [upcError, setUpcError] = useState('');   // the UPC dialog's own message: never left on the page behind it
  const [showCam, setShowCam] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [labels, setLabels] = useState(null); // { items, mode } for the LabelSheet
  const [upcPrompt, setUpcPrompt] = useState(null); // { target } awaiting a UPC
  // A scanned UPC that would fill in blanks on our stock, waiting on a person to
  // confirm the catalogue named the right shoe. Nothing is written until they do.
  const [upcCheck, setUpcCheck] = useState(null);
  const [upcCheckBusy, setUpcCheckBusy] = useState(false);
  const [upcInput, setUpcInput] = useState('');
  const [noUpcFound, setNoUpcFound] = useState(false);
  const [flash, setFlash] = useState(null);
  const [prefs, setPrefs] = useState(loadPrefs);
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const inputRef = useRef(null);
  const saveKey = useRef(commitKeyHolder());            // one-time save code — src/lib/commitKey.js
  const flashTimer = useRef(null);
  const isMobile = useMediaQuery('(max-width: 768px)');

  // Loud per-scan feedback, same as Shelve / Existing Stock — staff are looking at
  // the shoe, not the screen.
  function pulse(kind, text) {
    setFlash({ kind, text });
    try { navigator.vibrate?.(kind === 'err' ? [30, 40, 30] : 30); } catch { /* unsupported */ }
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1600);
  }
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  // Keep the field hot for a HID scanner gun. Never while the camera is open (iOS
  // keyboard trap) and never on mobile, where a forced focus suppresses the keyboard.
  useEffect(() => {
    if (showCam || isMobile) return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [showCam, isMobile, found]);

  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      if (showCam) { setShowCam(false); return true; }
      if (found) { setFound(null); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam, found]);

  function reset() { setFound(null); setInput(''); setError(''); setShowUnits(false); }
  // The size picks the UPC: the one we hold for that size, or none (→ the print asks
  // the catalogue, then a person). A UPC scanned on the way in stays only with its size.
  const pickSize = (size, extra = {}) => setFound((f) => ({ ...f, ...extra, size, upc: f.upcBySize?.[size] || '' }));

  // A VIN goes straight to the unit. Any other code is checked against OUR OWN
  // stock first (api/items/find) and only then against the third-party catalogue:
  // a pair we've already handled is the authoritative record, and it's exactly the
  // kind the catalogue tends not to know — old stock, in-store buys, hand-entered
  // SKUs. A local hit also lists the real units, so staff jump to an existing VIN
  // instead of minting a duplicate.
  // A gun does not wait for the lookup: the field stays open and scans are looked up one after
  // another, in order (the same rule as Scan Out and Box swap). The last one is what stays on screen.
  const chain = useRef(Promise.resolve());
  const routeScan = (raw) => {
    const code = String(raw || '').trim();
    if (!code) return;
    setInput(''); setError('');
    chain.current = chain.current.then(() => lookUp(code)).catch(() => {});
  };
  async function lookUp(code) {
    setBusy(true);
    try {
      if (isVinCode(code)) {
        const vin = code.toUpperCase();
        let item;
        try { ({ item } = await api.itemLookup(vin)); }
        catch (err) {
          if (err.unauthorized) return onSignOut();
          // A sticker no pair wears: say what the sticker is and what to do, and keep a record
          // (a failed scan must say what to do, and leave a row - docs/context/scan-failures.md).
          if (err.status !== 404) throw err;
          let msg = `No pair wears the sticker ${vin}. If the pair in your hand is not in the system, scan its old box UPC or type its SKU to give it a number.`;
          if (isRollVin(vin)) {
            try { const info = await api.checkVin(vin); msg = stickerScanMessage(vin, info, msg); } catch { /* keep the plain sentence */ }
          }
          api.scanFailure({ code: vin, reason: 'not_found', detail: msg, screen: 'box-labels' });
          setFound(null); setError(msg); pulse('err', 'No pair wears that sticker.');
          return;
        }
        setFound({ kind: 'item', item });
        pulse('vin', `${item.name || item.sku || item.vin}${item.size ? ` · US ${sizeLabel(item.size, item.gender, item.name)}` : ''}`);
        return;
      }

      const upc = isUpcCode(code);
      // OUR stock first. If that look-up FAILS, stop: falling through to the catalogue would show
      // the shoe as "not in inventory" and invite a second number for a pair that already has one.
      let local;
      try { local = await api.itemsFind(code); }
      catch (err) {
        if (err.unauthorized) return onSignOut();
        setFound(null);
        setError(`Your inventory could not be checked for ${code} (${err.message || 'no answer from the server'}), so nothing is shown. Scan it again in a moment. Do not give the pair a new number until this check works.`);
        pulse('err', 'Inventory could not be checked.');
        return;
      }
      if (local?.product) {
        const p = local.product;
        // A UPC names ONE size. The card used to carry "the first UPC any unit had",
        // so a label for the 12 printed with the 11's barcode and never asked. Keep
        // them per size and let the size pick the UPC (`pickSize`).
        const upcBySize = {};
        for (const u of local.units || []) if (u.size && upcDigits(u.upc) && !upcBySize[u.size]) upcBySize[u.size] = upcDigits(u.upc);
        const size = p.sizes?.length === 1 ? p.sizes[0] : '';
        setFound({
          kind: 'product', from: 'inventory', name: p.name || code, sku: p.sku || (upc ? '' : code),
          upcBySize, upc: upcBySize[size] || '', colorway: p.colorway || '', gender: p.gender || '', image: '',
          // One size in stock → it's almost certainly the pair in hand; preselect it.
          size,
          sizeOptions: (p.sizes || []).slice().sort(compareSizes),
          units: local.units || [],
          total: Number(local.total) || (local.units || []).length,
        });
        pulse('vin', `${p.name || p.sku} — ${local.units.length} in your inventory.`);
        askUpcCheck(code, upc);
        return;
      }

      // Not ours → the catalogue. UPC first, since only the UPC proxy hands back
      // the exact scanned size.
      const { product: p } = upc ? await api.searchUpc(code) : await api.searchSku(code);
      setFound({
        // Only Alias knew this barcode: the code is a guess until somebody reads the
        // label (src/components/AliasCodeCheck.jsx) — a label prints the code as fact.
        codeCheck: aliasOnlyCode(p, upc ? code : ''),
        kind: 'product', from: 'catalogue', name: p.name || code, sku: p.sku || (upc ? '' : code),
        // A scanned UPC belongs to the size it came back with — changing the size
        // drops it (the catalogue will be asked for the new size's at print time).
        upcBySize: upc && p.scannedSize ? { [p.scannedSize]: code } : {},
        upc: upc && p.scannedSize ? code : (upc ? code : ''),
        colorway: p.colorway || '', gender: p.gender || '', image: p.image || '',
        size: p.scannedSize || '', sizeOptions: (p.sizes || []).slice().sort(compareSizes),
        units: [],
      });
      pulse(p.scannedSize ? 'vin' : 'dup', p.scannedSize
        ? `${p.name || p.sku} · US ${sizeLabel(p.scannedSize, p.gender, p.name)}`
        : `${p.name || p.sku} — pick the size below.`);
      askUpcCheck(code, upc);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // The catalogue's own 404 reads as a dead end; say what to try instead.
      const msg = /No product found/i.test(err.message || '')
        ? `${err.message} It isn’t in your inventory either — scan the pair’s VIN sticker, or try the ${isUpcCode(code) ? 'SKU' : 'box UPC'} instead.`
        : err.message;
      setError(msg); pulse('err', 'Not found.');
    } finally { setBusy(false); }
  }

  // This tool is where UPCs get read off real boxes, so a scan here is the chance to
  // fill the code in on the pairs that have none (old stock, in-store buys, and
  // everything whose borrowed code was cleared in the 2026-09-03 repair). It runs
  // AFTER the answer is on screen and never blocks it: the scan's job is the label,
  // and a question about the catalogue must not stand between a hand and a printer.
  // Nothing is written until the person says the shoe matches — see
  // api/items/backfill-upc.js for why a catalogue hit isn't trusted on its own.
  function askUpcCheck(code, isUpc) {
    if (!isUpc) return;
    api.backfillUpc(code)
      .then((r) => { if (r?.confirm) setUpcCheck(r.confirm); })
      .catch(() => { /* the scan's own answer stands */ });
  }
  async function confirmUpcCheck() {
    const c = upcCheck;
    if (!c) return;
    setUpcCheckBusy(true);
    try {
      const r = await api.backfillUpc(c.upc, { sku: c.sku, size: c.size });
      setUpcCheck(null);
      if (!r?.updated) return;
      pulse('vin', `UPC saved to ${r.updated} pair${r.updated === 1 ? '' : 's'} · ${r.sku} US ${r.size}`);
      // Those pairs answer to this code now, so re-ask: the tool can offer their
      // VINs instead of the catalogue's anonymous "print a label only".
      const local = await api.itemsFind(c.upc).catch(() => null);
      if (local?.product) {
        const p = local.product;
        setFound({
          kind: 'product', from: 'inventory', name: p.name || c.upc, sku: p.sku || '',
          // The UPC just confirmed belongs to exactly one size; carry it under that size.
          upcBySize: c.size ? { [c.size]: upcDigits(c.upc) } : {},
          upc: c.size ? upcDigits(c.upc) : '', colorway: p.colorway || '', gender: p.gender || '', image: '',
          size: c.size || (p.sizes?.length === 1 ? p.sizes[0] : ''),
          sizeOptions: (p.sizes || []).slice().sort(compareSizes),
          units: local.units || [],
          total: Number(local.total) || (local.units || []).length,
        });
      }
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setUpcCheck(null); setError(err.message);
    } finally { setUpcCheckBusy(false); }
  }

  // Jump from a matching unit into the VIN flow (workflow 2) without re-scanning.
  async function useUnit(vin) {
    setBusy(true); setError('');
    try {
      const { item } = await api.itemLookup(vin);
      setFound({ kind: 'item', item });
      pulse('vin', `${vin} — print its box label.`);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setBusy(false); }
  }

  // ---- printing -------------------------------------------------------------
  // A box label without a UPC has no barcode, which defeats the point — so when the
  // record has none, ask for it before printing (skippable).
  // No UPC on the record → ask the CATALOGUE for this size's barcode before asking a
  // person: StockX carries one per size, and on the first check it matched the number
  // already on our own pair. The prompt still opens, pre-filled and saying where the
  // number came from, so the one tap that prints is also the one look that checks it.
  // A pair that is Sold or Shipped is on record as gone. A label for it is sometimes right (a
  // return in your hand), so it is asked, not refused.
  const goneOk = (t) => !(t?.vin && (t.status === 'sold' || t.status === 'shipped'))
    || window.confirm(`${t.vin} is marked ${statusLabel(t.status)}, so on our record it is not in the building. Print a label for it anyway? Printing does not change its status.`);
  async function printBox(target) {
    if (!goneOk(target)) return;
    if (upcDigits(target.upc)) { setLabels({ items: [target], mode: 'upc' }); return; }
    setUpcPrompt({ ...target, lookingUp: !!(target.sku && target.size), fromCatalogue: null });
    setUpcInput(''); setNoUpcFound(false); setError(''); setUpcError('');
    if (!target.sku || !target.size) return;
    try {
      const r = await api.upcForSize(target.sku, target.size);
      setUpcPrompt((cur) => (cur ? { ...cur, lookingUp: false, fromCatalogue: r.upc ? r : null } : cur));
      if (r.upc) setUpcInput(r.upc);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setUpcPrompt((cur) => (cur ? { ...cur, lookingUp: false } : cur)); // fall back to asking
    }
  }
  async function confirmUpc() {
    const t = upcPrompt;
    const digits = upcDigits(upcInput);
    if (!noUpcFound && ![8, 12, 13].includes(digits.length)) {
      setUpcError('Enter a valid UPC of 8, 12 or 13 digits, or tick “No UPC found”.'); return;
    }
    setBusy(true); setUpcError('');
    try {
      if (noUpcFound) {
        setLabels({ items: [t], mode: 'upc' }); // text-only fallback label
      } else {
        // On a real unit the UPC is worth keeping — next reprint won't ask again.
        if (t.vin) {
          try { await api.setItemUpc(t.vin, digits); }
          catch (err) {
            // The server found this UPC on file for another shoe or size: ask, then save it knowingly.
            if (err.data?.code !== 'upc_other_shoe') throw err;
            const o = err.data.other || {};
            if (!window.confirm(`That UPC is already on file for ${o.name || o.sku || 'another shoe'} size ${o.size || '?'}. Check the box. Is ${digits} really the UPC of this pair? Press OK to save it, or Cancel to type it again.`)) return;
            await api.setItemUpc(t.vin, digits, true);
          }
        }
        const updated = { ...t, upc: digits };
        setFound((f) => (f?.kind === 'item'
          ? { ...f, item: { ...f.item, upc: digits } }
          : { ...f, upc: digits, upcBySize: { ...(f.upcBySize || {}), ...(f.size ? { [f.size]: digits } : {}) } }));
        setLabels({ items: [updated], mode: 'upc' });
      }
      setUpcPrompt(null);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setUpcError(err.message || 'The UPC could not be saved. Try again.');
    } finally { setBusy(false); }
  }

  // ---- mint a unit ----------------------------------------------------------
  // Old stock that isn't in the system: one 'existing' unit, so it bypasses the PH
  // team exactly like a counted shelf does. It goes in With Box (the replacement box
  // label IS its box) and lands in the normal needs-shelf queue to be put away.
  async function createUnit() {
    const p = found;
    setShowConfirm(false); setBusy(true); setError('');
    try {
      const item = {
        name: p.name, sku: p.sku, size: p.size, upc: upcDigits(p.upc) || '',
        image: p.image, colorway: p.colorway, gender: p.gender || null,
        withBox: true, source: 'manual',
      };
      const payload = {
        kind: 'existing', noShelf: true,
        batch: { origin: 'Box label — no box' },
        items: [item],
      };
      // Save once: a retry of this exact pair carries the same code (src/lib/commitKey.js).
      const res = await api.batchCommit({ ...payload, commitKey: saveKey.current.take(payload) });
      saveKey.current.done();
      const vin = res.vins[0];
      setFound({ kind: 'item', justCreated: true, item: { ...item, vin, status: 'needs_shelf' } });
      pulse('vin', `${vin} created — print both labels.`);
      setLabels({ items: [{ ...item, vin }], mode: 'upc' }); // box label first
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setBusy(false); }
  }

  const it = found?.kind === 'item' ? found.item : null;
  const p = found?.kind === 'product' ? found : null;
  const needSize = p && !String(p.size || '').trim();
  const needCheck = !!p?.codeCheck;

  return (
    <div className="app">
      <TopBar title="Box Labels" onHome={onHome} onSignOut={onSignOut} />

      <div className="card">
        {flash && (
          <div className={`scan-flash scan-flash--${flash.kind}`} role="status" aria-live="assertive">
            <span className="scan-flash-ic">{flash.kind === 'err' ? '!' : '✓'}</span>
            <span>{flash.text}</span>
          </div>
        )}
        <p className="muted sm">
          Replacement labels for a pair with <b>no box</b>. Scan its <b>VIN</b> to reprint the box label for a pair
          already in the system, or scan the <b>old box UPC</b> / type a <b>SKU</b> for old stock that isn’t —
          then either print the label on its own or give the pair a VIN first.
        </p>

        <form className="searchrow" onSubmit={(e) => { e.preventDefault(); routeScan(input); }}>
          <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off"
            placeholder="Scan a VIN or box UPC — or type a SKU" data-testid="boxlbl-input"
            value={input} onChange={(e) => setInput(e.target.value)} />
          <button className="btn primary" disabled={!input.trim()}>{busy ? '…' : 'Find'}</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera">
            <Icon name="camera" /> {showCam ? 'Close camera' : 'Scan with camera'}
          </button>
        </form>

        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner mode="rescale" onDetected={(c) => { setShowCam(false); routeScan(c); }}
              onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
          </Suspense>
        )}
        {error && <div className="error mt">{error}</div>}
      </div>

      {/* Already a real unit — scanned VIN, or one we just minted. */}
      {it && (
        <div className="card" data-guide="boxlbl-pair">
          <div className="dcard-top">
            <CopyText text={it.vin} className="vin">{it.vin}</CopyText>
            {it.status && <StatusPill status={it.status} />}
          </div>
          <CopyText text={it.name} className="dcard-name">{it.name || '—'}</CopyText>
          <div className="dcard-line">
            <span>Size {it.size ? `US ${sizeLabel(it.size, it.gender, it.name)}` : '—'}</span>
            <CopyText text={it.sku} className="muted">{it.sku || '—'}</CopyText>
          </div>
          <div className="muted sm">
            {upcDigits(it.upc)
              ? <CopyText text={upcDigits(it.upc)}>UPC {upcDigits(it.upc)}</CopyText>
              : 'No UPC on file — we’ll ask for it before printing.'}
            {(itemSiteLabel(it) || it.location_label) ? ` · ${itemSiteLabel(it) || it.location_label}` : ''}
          </div>
          {found.justCreated && (
            <p className="ok sm mt">
              The pair now has its own number and is <b>In Stock</b>. Print <b>both</b> labels: the box label goes on the
              replacement box, the VIN sticker on the shoe. It has <b>no location yet</b>: scan it on <b>Move Shoe</b> when
              you put it away.
            </p>
          )}
          <div className="nobox-actions mt">
            <button className="btn primary" disabled={busy} onClick={() => printBox(it)}>
              <Icon name="print" /> Print box label
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => { if (goneOk(it)) setLabels({ items: [it], mode: 'vin' }); }}>
              <Icon name="print" /> {found.justCreated ? 'Print VIN label' : 'Reprint VIN label'}
            </button>
            <button className="btn ghost" onClick={reset}>Next shoe</button>
          </div>
        </div>
      )}

      {/* A catalogue hit with no unit behind it — label only, or mint a VIN too. */}
      {p && (
        <div className="card" data-guide="boxlbl-shoe">
          <div className="dcard-top">
            <CopyText text={p.name} className="dcard-name">{p.name}</CopyText>
            <span className="muted sm">{p.from === 'inventory' ? 'From your inventory' : 'From the catalogue'}</span>
          </div>
          <div className="muted sm"><CopyText text={p.sku}>{p.sku || '—'}</CopyText>{p.colorway ? ` · ${p.colorway}` : ''}</div>
          <div className="muted sm">{upcDigits(p.upc)
            ? <CopyText text={upcDigits(p.upc)}>UPC {upcDigits(p.upc)}</CopyText>
            : 'No UPC — we’ll ask for it before printing.'}</div>

          {/* Already in stock. One line, not a list: the fast path for a pair that has a
              VIN is to SCAN the VIN — the list is here for the pair that turns out to
              have one after a SKU was scanned, so nobody mints a duplicate. */}
          {p.units?.length > 0 && (
            <div className="boxlbl-units">
              <div className="muted sm mt">
                <b>{p.total || p.units.length}</b> of this style already in inventory — if the pair in your hand
                has a VIN sticker, scan it to reprint its labels.{' '}
                <button type="button" className="btn sm ghost" onClick={() => setShowUnits((v) => !v)}>
                  {showUnits ? 'Hide the list' : 'Show the list'}
                </button>
              </div>
              {showUnits && (
                <>
                  {p.total > p.units.length && (
                    <div className="muted xs">The newest {p.units.length} are listed — for an older one, scan its VIN sticker.</div>
                  )}
                  {p.units.map((u) => (
                    <div className="boxlbl-unit" key={u.vin}>
                      <span className="vin">{u.vin}</span>
                      <span>{u.size ? `US ${sizeLabel(u.size, p.gender, p.name)}` : '—'}</span>
                      <StatusPill status={u.status} />
                      <span className="muted sm">{inboundSiteLabel(u.site) || 'Unknown location'}</span>
                      <button className="btn sm ghost" disabled={busy} onClick={() => useUnit(u.vin)}>Use this VIN</button>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
          <div className="dcard-line mt">
            {/* The dropdown lists the sizes the lookup knows — our own stock for an
                inventory hit, the catalogue's run otherwise — because a pick can't be
                mistyped. But a label is sometimes for a size that is in NEITHER list
                (the pair in hand is the first 12.5 we've had), so "Other size…" opens
                the free box. Not a guard: the size printed is the size in hand. */}
            <label className="sm">Size&nbsp;
              {p.sizeOptions?.length && !p.customSize ? (
                <select value={p.size} onChange={(e) => {
                  if (e.target.value === '__other') pickSize('', { customSize: true });
                  else pickSize(e.target.value);
                }}>
                  <option value="">— pick —</option>
                  {p.sizeOptions.map((s) => <option key={s} value={s}>US {sizeLabel(s, p.gender, p.name)}</option>)}
                  <option value="__other">Other size…</option>
                </select>
              ) : (
                <>
                  <input className="sz-input" value={p.size} placeholder="US" autoFocus={!!p.customSize && !isMobile}
                    onChange={(e) => pickSize(e.target.value)} />
                  {p.customSize && (
                    <button type="button" className="btn sm ghost" onClick={() => pickSize('', { customSize: false })}>
                      Pick from the list
                    </button>
                  )}
                </>
              )}
            </label>
            {p.customSize && <span className="muted xs">Typed sizes print as written — 12.5, 8W, 6Y.</span>}
          </div>
          {needCheck && (
            <AliasCodeCheck key={p.codeCheck} code={p.codeCheck} current={p.sku} where="the shoe’s tongue label or its box" onSignOut={onSignOut}
              onConfirm={() => setFound((f) => ({ ...f, codeCheck: '' }))}
              onFix={({ found: hit, sizes, ...fix }) => setFound((f) => ({
                ...f, ...fix, name: fix.name || fix.sku, codeCheck: '',
                sizeOptions: sizes.length ? sizes.slice().sort(compareSizes) : f.sizeOptions,
              }))} />
          )}
          {needSize && <p className="muted sm">Pick the size — a box label without one can’t be shelved or sold from.</p>}
          <div className="nobox-actions mt">
            <button className="btn primary" disabled={busy || needSize || needCheck} onClick={() => printBox(p)}>
              <Icon name="print" /> Print box label only
            </button>
            <button className={`btn ${p.units?.length ? 'ghost' : ''}`} disabled={busy || needSize || needCheck} onClick={() => setShowConfirm(true)}>
              <Icon name="box" /> Give it a VIN + print both
            </button>
            <button className="btn ghost" onClick={reset}>Next shoe</button>
          </div>
          <p className="muted sm mt">
            <b>Label only</b> just prints — nothing is recorded. <b>Give it a VIN</b> counts the pair into inventory as
            existing stock (never seen by the PH team) so it can be shelved, located and sold
            {p.units?.length ? ' — only for a pair that isn’t already in the list above.' : '.'}
          </p>
        </div>
      )}

      {showConfirm && p && (
        <Modal type="warn" title={`Count ${p.name} · US ${sizeLabel(p.size, p.gender, p.name)} into inventory?`}
          message={'This creates ONE new pair with its own VIN. It is recorded as existing stock: the system treats it as already listed, so the PH team never sees it and nobody is asked to list it. Only do this if the pair is not in the system yet. If it already has a VIN sticker, scan that instead.'
            + (p.units?.length ? ` Heads up: ${p.units.length} pair${p.units.length === 1 ? '' : 's'} with this code ${p.units.length === 1 ? 'is' : 'are'} already in inventory — creating another will double-count it.` : '')}
          onClose={() => setShowConfirm(false)}>
          <button className="btn primary" disabled={busy} onClick={createUnit}>Confirm — create the VIN</button>
          <button className="btn ghost" onClick={() => setShowConfirm(false)}>Cancel</button>
        </Modal>
      )}

      {upcPrompt && (
        <div className="modal-overlay" onClick={() => !busy && setUpcPrompt(null)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Box label — UPC needed</h3>
            <p className="modal-msg">
              <b>{upcPrompt.name || upcPrompt.sku || upcPrompt.vin}</b>{upcPrompt.size ? ` · US ${sizeLabel(upcPrompt.size, upcPrompt.gender, upcPrompt.name)}` : ''} has no UPC on file.
              {upcPrompt.lookingUp
                ? ' Checking the catalogue for this size…'
                : upcPrompt.fromCatalogue
                  ? <> <b>Found on StockX</b> for this size ({upcPrompt.fromCatalogue.product?.name}). Check it against the tongue label if you can, then print.</>
                  : <> Read it off the <b>tongue label inside the shoe</b> (or the old box) so the new label scans normally.</>}
              {upcPrompt.vin ? ' It’s saved to this pair for next time.' : ''}
            </p>
            <input className="nobox-upc-input" autoFocus={!isMobile} inputMode="numeric" autoComplete="off"
              placeholder="Scan or type the UPC (12–13 digits)" value={upcInput} disabled={noUpcFound || busy}
              onChange={(e) => setUpcInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmUpc(); }} />
            <label className="nobox-noupc-check">
              <input type="checkbox" checked={noUpcFound} disabled={busy} onChange={(e) => setNoUpcFound(e.target.checked)} />
              No UPC found — print a label without a barcode
            </label>
            {upcError && <div className="error sm mt">{upcError}</div>}
            <div className="modal-actions">
              <button className="btn ghost" disabled={busy} onClick={() => setUpcPrompt(null)}>Cancel</button>
              <button className="btn primary" disabled={busy || (!noUpcFound && !upcDigits(upcInput))} onClick={confirmUpc}>
                {busy ? '…' : (noUpcFound ? 'Print without UPC' : 'Save & print')}
              </button>
            </div>
          </div>
        </div>
      )}

      <UpcCheck candidate={upcCheck} busy={upcCheckBusy} onYes={confirmUpcCheck} onNo={() => setUpcCheck(null)} />

      {labels && <LabelSheet items={labels.items} mode={labels.mode} onClose={() => setLabels(null)} />}
      {/* The "?" guide (docs/context/page-guide.md). The dialogs explain themselves: no key.
          A scan made while the guide is open is not taken, and the page says so. */}
      <PageGuide name="Box Labels" help={BOX_LABELS_HELP} tour={boxLabelsTour}
        closeSignal={guideShut + (labels ? 1000 : 0) + (upcPrompt ? 2000 : 0) + (showConfirm ? 4000 : 0) + (upcCheck ? 8000 : 0)}
        helpKey={boxLabelsHelpKey({ camera: showCam, error: !!error, kind: found?.kind || null, status: it?.status, justCreated: !!found?.justCreated,
          needCheck, needSize: !!needSize, from: p?.from, units: p?.units?.length || 0 })}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); pulse('err', 'The guide was open, so that scan was not taken. Scan it again.'); } }} />
    </div>
  );
}
