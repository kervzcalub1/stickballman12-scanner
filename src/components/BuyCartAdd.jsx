// "What are you buying?" — the buyer's half of a gift-card request. BUYER-ONLY: staff
// never see this card, which is why nothing in it is conditional on a role.
//
// Enter a SKU or scan the barcode, tap EVERY size you found at that price, photograph
// the shoe, type what the ticket says — and asking is the same press as adding.
//
// What the buyer does NOT see here: the cost stack, what a pair lands at, and the buy
// call. All three are how the desk decides whether the pair is worth buying, and the
// party being judged does not get to read the ruling before asking.
//
// **The buy call is NOT made here (2026-09-10).** This screen used to fetch Alias and
// StockX in the buyer's browser, work out a Buy / Watch / Pass, show it to them, and
// POST it — which meant the person asking for the money supplied the figures that
// justified releasing it, and could read our call before we made it. Both halves were
// wrong. The market is now read server-side when the line is added (`cart/line`), and
// the call belongs to whoever approves the request (`canSeeBuyCall`).
//
// It is the same single upstream read, moved rather than added: tapping a size used to
// block on a quote, so a buyer who tried three sizes and added one spent three calls.
// Now the tap is instant and the add spends one — and if the market cannot be read at
// all, the line is still added, unpriced, because a pair not getting bought is worse
// than an approver pressing "Price it".
//
// **A pair the desk will turn down can still be added, on purpose.** The buyer is
// standing in the shop and may know something the market data doesn't. A tool that
// refuses to record what someone wants to buy just moves the conversation to a chat app
// where nobody can audit it.
import React, { useState, lazy, Suspense } from 'react';
import { api } from '../api.js';
import { AliasCodeCheck, aliasOnlyCode } from './AliasCodeCheck.jsx';
import { PriceInput } from './common.jsx';
import { Icon } from './NavIcons.jsx';
import { calcCostBreakdown, calcPayout, dealVerdict, DEFAULT_FEE_PCT } from '../lib/payout.js';
import { parseBuyPaste, sizeKey } from '../lib/buyPaste.js';
import { compareSizes, buySizeLabel } from '../lib/codes.js';

// Lazy, like every other camera surface here — the decoder is a large chunk and most
// buyers type the code.
const CameraScanner = lazy(() => import('./CameraScanner.jsx'));

const money = (n) => (n == null || !Number.isFinite(Number(n)) ? '—' : `$${Number(n).toFixed(2)}`);
export const VERDICT_LABEL = { buy: 'Buy', watch: 'Watch', pass: 'Pass' };

export function VerdictChip({ verdict, className = '' }) {
  if (!verdict) return null;
  return <span className={`bc-verdict ${verdict} ${className}`}>{VERDICT_LABEL[verdict] || verdict}</span>;
}

/**
 * The PROSE behind a stored line's call — the sentence and the risk band the Payout
 * Calculator prints under its verdict, re-derived from the snapshot on the row.
 *
 * The numbers are NOT re-derived: `verdict`, `profit`, `roi` and `best_platform` are
 * rendered from the columns, so there is exactly one source of truth for anything a
 * person decides on. This only fills in what was never stored — `dealVerdict`'s note,
 * risk and spread — from the same inputs the server used, so the two cannot disagree.
 *
 * Returns null when the line carries no market price at all, which is the honest answer:
 * nobody priced it, and that is different from having priced it badly.
 */
export function lineCall(line, stack = {}, criteria) {
  const shelf = Number(line?.shelf_price);
  if (!(shelf > 0)) return null;
  const alias = Number(line.alias_price) > 0 ? Number(line.alias_price) : null;
  const stockx = Number(line.stockx_price) > 0 ? Number(line.stockx_price) : null;
  if (!alias && !stockx) return null;
  const cost = calcCostBreakdown({ ...stack, shelfPrice: shelf });
  const payouts = [
    ...(alias ? [calcPayout('alias', alias, cost.finalCost, DEFAULT_FEE_PCT.alias)] : []),
    ...(stockx ? [calcPayout('stockx', stockx, cost.finalCost, DEFAULT_FEE_PCT.stockx)] : []),
  ];
  // The same rule the server judged it by (api/_lib/buycart.js repriceLine): the criteria in
  // force and, when the line carries this size's sales snapshot, the market-sales criterion —
  // so the sentence explains a Watch that the sales (or a custom ROI) caused.
  const snap = line.market_sales && typeof line.market_sales === 'object' ? line.market_sales : null;
  const sameSize = snap && (snap.size == null || String(snap.size).trim().toLowerCase() === String(line.size ?? '').trim().toLowerCase());
  return dealVerdict(payouts, cost.finalCost, line.liquidity || '', { criteria, ...(sameSize ? { market: snap } : {}) });
}

export function BuyCartAdd({ cart, onAdded, onSignOut }) {
  const [skuInput, setSkuInput] = useState('');
  const [product, setProduct] = useState(null);
  // SIZES, plural. A buyer working a shelf finds the same shoe in an 8, a 9 and a 10 at
  // one price, and asking about them one at a time is three round trips and three photo
  // checks for one decision.
  const [sizes, setSizes] = useState([]);
  // A size the shoe's list doesn't have, typed in. A new release can come back with no sizes
  // at all, and size is required, so this is the buyer's way through.
  const [typedSize, setTypedSize] = useState('');
  const [typedSizes, setTypedSizes] = useState([]);
  const [shelf, setShelf] = useState('');
  // ONE PRICE, WITH EXCEPTIONS. A shelf of the same shoe is usually one ticket price, and
  // making the buyer type it once per size would be the kind of retyping that gets a
  // size skipped. But a run often breaks — the 12.5 and the 13 sit at a different price
  // — and before this the only way to send those was a second request at a second price.
  // So `shelf` is what every selected size costs, and this map holds the ones that don't.
  // Keyed by the size label; blank means "use the shelf price".
  const [sizePrice, setSizePrice] = useState({});
  // HOW MANY THE SHOP HAS, per size. The buyer states no quantity to buy — that is the
  // approver's decision — but how many are actually on the shelf is the observation the
  // approver was missing when they chose one, and only the person standing there can
  // make it. Keyed by size label like `sizePrice`; blank means "didn't count", which is
  // a different answer from any number and is left as one.
  const [sizeAvail, setSizeAvail] = useState({});
  // PREMIUM, and a tip the buyer proposes for THIS shoe only (per pair) — docs/context/
  // buy-cart.md "Premium shoes". The desk approves or declines it on the Telegram card.
  const [premium, setPremium] = useState(false);
  const [tip, setTip] = useState('');
  // FULL BOX — the pair comes in its own box, complete (Andrew, 2026-11-02). Unticked = not said.
  const [fullBox, setFullBox] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showCam, setShowCam] = useState(false);
  // PASTE WHAT THE SUPPLIER SENT ("100000317 / Sizes 8-12 $50"). It only fills the form:
  // the sizes come up selected and the price typed, and the buyer checks them there —
  // nothing is asked until they press Ask (the owner's rule, 2026-10-24).
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');
  // What the paste said, kept beside the form while the buyer reviews it.
  const [fromPaste, setFromPaste] = useState(null);

  const shelfNum = Number(String(shelf).replace(/[$,\s]/g, ''));
  const tipNum = Number(String(tip).replace(/[$,\s]/g, ''));
  // A blank tip box on a premium shoe is not $0: it means "no tip proposed — the desk decides".
  // Photos already on this request for the shoe on screen. Keyed by STYLE CODE, so a
  // buyer sending a 7, an 8 and a 9 of one pair photographs it once.
  const shots = (cart.files || []).filter((f) => f.kind === 'shoe'
    && String(f.sku || '').toUpperCase() === String(product?.sku || '').toUpperCase());

  // No "lands at" here any more. The cost stack moved to the desk (`canWriteCosts`), so
  // what a pair lands at is now derived entirely from rates the buyer cannot see — and
  // printing the result would hand them the stack one subtraction at a time. They state
  // the ticket price; the desk decides what it means.

  // A scanned code is either a barcode off the box (all digits — a UPC, which names ONE
  // size) or a style code printed on the label. Sending a UPC to the SKU search finds
  // nothing, so route on the shape rather than making the buyer choose.
  async function routeScan(code) {
    const raw = String(code || '').trim();
    if (!raw) return;
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 12 && digits.length <= 14) {
      setBusy('look'); setError(''); setProduct(null); setSizes([]);
      try {
        const { product: p0 } = await api.searchUpc(digits);
        // Only Alias knew the barcode: hold the shoe until the buyer reads the box —
        // the desk prices and approves whatever code this names
        // (src/components/AliasCodeCheck.jsx).
        const p = p0 ? { ...p0, codeCheck: aliasOnlyCode(p0, digits) } : p0;
        setProduct(p);
        if (p?.codeCheck) { setSkuInput(p.sku); return; }
        if (p?.sku) setSkuInput(p.sku);
        // A UPC identifies one size's box, so it comes back with that size already
        // known — price it straight away rather than asking for a tap that has only
        // one possible answer.
        if (p?.size) { setBusy(''); await tapSize(p.size); return; }
      } catch (err) {
        if (err.unauthorized) return onSignOut();
        setError(err.message);
      } finally { setBusy(''); }
      return;
    }
    setSkuInput(raw);
    lookUp(null, raw);
  }

  async function lookUp(e, override, preset = null) {
    e?.preventDefault();
    const sku = String(override || skuInput || '').trim();
    if (!sku) return;
    setBusy('look'); setError(''); setProduct(null); setSizes([]); setSizePrice({}); setSizeAvail({});
    if (!preset) setFromPaste(null);
    try {
      const { product: p } = await api.searchSku(sku);
      setProduct(p);
      if (p?.sku) setSkuInput(p.sku);
      if (preset && p) {
        // Pasted sizes take the catalogue's own label where there is one ("10.5" → the
        // chip that says 10.5). One the catalogue doesn't list stays selected — the buyer
        // is looking at the shelf, the catalogue isn't — but is flagged for review.
        const labels = (p.sizes || []).map((s) => String(typeof s === 'string' ? s : (s.size ?? s.label ?? '')));
        const picked = preset.sizes.map((sz) => labels.find((l) => sizeKey(l) === sizeKey(sz)) || sz);
        setSizes(picked);
        const avail = {};
        preset.sizes.forEach((sz, i) => { if (preset.available[sz]) avail[picked[i]] = String(preset.available[sz]); });
        setSizeAvail(avail);
        // A line priced apart from the run ("11-12 $60") keeps its own price on its size.
        const own = {};
        preset.sizes.forEach((sz, i) => { if (preset.sizePrice?.[sz] != null) own[picked[i]] = String(preset.sizePrice[sz]); });
        setSizePrice(own);
        const extra = picked.filter((sz) => !labels.includes(sz));
        setFromPaste({ ...preset, extra, unlisted: labels.length ? extra : [] });
      }
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setBusy(''); }
  }

  function usePaste() {
    const r = parseBuyPaste(pasteText);
    if (!r.sku) { setError('Couldn’t find a SKU in that — put the style code on its own line.'); return; }
    if (!r.sizes.length) { setError(`Found ${r.sku} but no sizes — write them like "Sizes 8-12" or "8, 9, 10.5".`); return; }
    if (r.price != null) setShelf(String(r.price));
    setPasting(false); setPasteText('');
    setSkuInput(r.sku);
    lookUp(null, r.sku, r);
  }

  // Just a selection now. The market read moved to the server, where the call is made
  // (`cart/line`) — so this no longer blocks the buyer on Alias while they are standing
  // at a shelf, and trying three sizes no longer spends three upstream calls.
  function tapSize(sz) {
    const v = String(sz);
    // Kept smallest → biggest, not in tap order: the lines, the card and the reply read that way.
    setSizes((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v].sort(compareSizes)));
    // Deselecting drops its own price with it. A stale override would come back the next
    // time that size was tapped and send a price the buyer typed for a different shoe.
    setSizePrice((cur) => {
      if (!(v in cur)) return cur;
      const next = { ...cur }; delete next[v]; return next;
    });
    // …and its count with it, for the same reason: a stale one would come back the next
    // time that size was tapped and report a shelf the buyer counted for another shoe.
    setSizeAvail((cur) => {
      if (!(v in cur)) return cur;
      const next = { ...cur }; delete next[v]; return next;
    });
    setError('');
  }

  function addTypedSize() {
    const v = typedSize.trim();
    if (!v) return;
    const labels = [...(product?.sizes || []), ...(fromPaste?.extra || []), ...typedSizes]
      .map((s) => String(typeof s === 'string' ? s : (s.size ?? s.label ?? '')));
    // A size that READS the same as one already on the list is that size: on a women's shoe
    // the chip for "8" already says "8 W", so a typed "8W" must pick it, not add a twin.
    const shown = (x) => showSize(x).toUpperCase().replace(/\s+/g, '');
    const known = labels.find((l) => sizeKey(l) === sizeKey(v)) || labels.find((l) => shown(l) === shown(v));
    if (!known) setTypedSizes((cur) => [...cur, v]);
    if (!sizes.includes(known || v)) tapSize(known || v);
    setTypedSize('');
  }

  // What one size actually costs: its own price if it has one, the shelf price otherwise.
  function priceFor(sz) {
    const own = Number(String(sizePrice[String(sz)] ?? '').replace(/[$,\s]/g, ''));
    return own > 0 ? own : shelfNum;
  }
  // Women's / youth sizes read as the box prints them ("9 W"); the stored size stays "9".
  const showSize = (sz) => buySizeLabel(sz, product?.gender, product?.name) || String(sz ?? '');
  const differing = sizes.filter((sz) => priceFor(sz) !== shelfNum).length;
  // How many of this size the shop has, or null for "didn't count". Never defaulted to a
  // number: a 1 nobody typed would read to the approver exactly like a 1 somebody did.
  function availFor(sz) {
    const n = Number(String(sizeAvail[String(sz ?? '')] ?? '').trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  const counted = (sizes.length ? sizes : [null]).filter((sz) => availFor(sz) != null).length;

  // A photo of the SHOE, hung off its style code. Required before the request can be
  // sent — the approver is deciding on something they cannot see, in a shop they are not
  // standing in, off a code that is four characters away from a different shoe.
  async function shoot(file) {
    if (!file || !product?.sku) return;
    setShooting(true); setError('');
    try {
      const { uploadUrl, key } = await api.cartFileSign(cart.id, 'shoe', file.type, product.sku);
      const put = await fetch(uploadUrl, { method: 'PUT', body: file });
      if (!put.ok) throw new Error('The photo did not upload. Try again.');
      await api.cartFileAttach({
        cartId: cart.id, kind: 'shoe', key, sku: product.sku, name: file.name,
        contentType: file.type, sizeBytes: file.size,
      });
      onAdded();
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setShooting(false); }
  }

  async function add() {
    if (!product?.sku || !(shelfNum > 0) || !sizes.length) return;
    setBusy('add'); setError('');
    try {
      // What the pair IS, and nothing about what it is worth. The server reads the
      // market and derives the call — anything sent from here would be the requester
      // supplying the figures that justify their own request, and is ignored.
      //
      // `with_you` — the buyer holds the pair and ships it on sale, which is what
      // actually happens to a shoe bought this way. Same default as the calculator.
      // One line per size, at the same shelf price. Sent in order and NOT in parallel:
      // each add re-reads the market server-side, and forty simultaneous ones would be
      // forty simultaneous Alias calls off one button.
      const lineFor = (sz) => ({
        // The price this SIZE is ticketed at, not the one at the top of the form.
        sku: product.sku, size: sz, shelfPrice: sz == null ? shelfNum : priceFor(sz),
        availableQty: availFor(sz),
        name: product.name || null, colorway: product.colorway || null,
        gender: product.gender || null, upc: product.upc || null,
        basis: 'with_you',
        premium, tipProposed: premium && tipNum > 0 ? tipNum : null,
        fullBox,
      });
      // Several sizes go in ONE call: the server prices them one at a time and the desk
      // gets ONE Telegram card for the shoe, answered with "size x qty" — not one per size.
      if (sizes.length > 1) await api.cartAddLines(cart.id, sizes.map(lineFor));
      else await api.cartAddLine(cart.id, lineFor(sizes[0]));
      // Clear the WHOLE form — the code, the shoe, the sizes, the prices, the count, and
      // with the shoe its photos (they hang off `product.sku`). The first version kept
      // the shoe, on the theory that the next size of the same style was the common
      // next action; the buyer said otherwise: every add is a fresh shoe, and a form
      // still showing the last one's code and photo count was being re-sent by mistake.
      setProduct(null); setSkuInput(''); setSizes([]); setTypedSizes([]); setTypedSize(''); setShelf(''); setSizePrice({}); setSizeAvail({});
      setPremium(false); setTip(''); setFullBox(false);
      setFromPaste(null);
      onAdded();
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setBusy(''); }
  }

  return (
    <section className="card bc-add">
      <h3 className="bc-h">Add a pair</h3>
      <form className="bc-add-find" onSubmit={lookUp}>
        <input className="input" value={skuInput} onChange={(e) => setSkuInput(e.target.value)}
          placeholder="SKU or style code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
        <button type="submit" className="btn primary" disabled={busy === 'look' || !skuInput.trim()}>
          {busy === 'look' ? 'Looking…' : 'Look up'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setShowCam((v) => !v)}>
          <Icon name="camera" /> {showCam ? 'Close' : 'Scan'}
        </button>
        <button type="button" className="btn ghost" aria-pressed={pasting} onClick={() => setPasting((v) => !v)}>
          {pasting ? 'Close' : 'Paste'}
        </button>
      </form>

      {pasting && (
        <div className="bc-paste">
          <label className="field">
            <span className="field-label">Paste what the supplier sent</span>
            <textarea className="input" rows={3} value={pasteText} onChange={(e) => setPasteText(e.target.value)}
              placeholder={'100000317\nSizes 8-12 $50'} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          </label>
          <div className="bc-paste-actions">
            <button type="button" className="btn primary sm" disabled={!pasteText.trim() || busy === 'look'} onClick={usePaste}>
              Fill in the form
            </button>
            <span className="muted xs">A range takes every half size (8-12 = 8, 8.5 … 12). You check it before anything is sent.</span>
          </div>
        </div>
      )}

      {error && <div className="error mt">{error}</div>}

      {product && (
        <div className="bc-add-body">
          <div className="bc-add-shoe">
            <b>{product.name || product.sku}</b>
            <span className="muted sm"> {product.sku}{product.colorway ? ` · ${product.colorway}` : ''}</span>
          </div>
          {product.codeCheck && (
            <AliasCodeCheck key={product.codeCheck} code={product.codeCheck} onSignOut={onSignOut}
              onConfirm={() => setProduct((x) => ({ ...x, codeCheck: '' }))}
              onFix={(fix) => { setSkuInput(fix.sku); lookUp(null, fix.sku); }} />
          )}

          {fromPaste && (
            <div className="bc-paste-review" role="status">
              <b>Check this before you ask.</b>{' '}
              From the paste: {fromPaste.sizes.length} size{fromPaste.sizes.length === 1 ? '' : 's'}
              {fromPaste.price != null ? ` at ${money(fromPaste.price)}` : ' — no price found, type it below'}.
              Untick any size the shop doesn’t have. Nothing goes to the desk until you press Ask.
              {Object.keys(fromPaste.sizePrice || {}).length > 0 && (
                <div className="bc-short sm">Priced apart: {Object.entries(fromPaste.sizePrice).map(([sz, v]) => `${sz} at ${money(v)}`).join(', ')}.</div>
              )}
              {(fromPaste.warnings || []).map((w) => <div key={w} className="bc-short sm">{w}</div>)}
              {fromPaste.unlisted.length > 0 && (
                <div className="bc-short sm">Not in this shoe’s size list: {fromPaste.unlisted.join(', ')} — still selected; untick if that’s a misread.</div>
              )}
              {fromPaste.unread.length > 0 && (
                <div className="muted xs">Ignored: {fromPaste.unread.join(' · ')}</div>
              )}
            </div>
          )}

          <div className="bc-sizes" role="group" aria-label="Size">
            {[...(product.sizes || []), ...(fromPaste?.extra || []), ...typedSizes].map((s) => {
              const label = typeof s === 'string' ? s : (s.size ?? s.label ?? '');
              const picked = sizes.includes(String(label));
              return (
                // `size-chip` is the app's existing size control (Receiving, the PH grid).
                // These shipped against a bare `chip`, which has no rule anywhere in
                // styles.css — so they rendered as the browser's default buttons: light
                // grey boxes on a dark screen, with no selected state at all. Same failure
                // as the `.table` one, and the same fix: use what already exists rather
                // than define a second chip beside it.
                <button key={label} type="button"
                  className={`size-chip ${picked ? 'on' : ''}`}
                  aria-pressed={picked} disabled={!!product.codeCheck}
                  onClick={() => tapSize(label)}>{showSize(label)}</button>
              );
            })}
            {!(product.sizes || []).length && !fromPaste?.extra?.length && !typedSizes.length && <span className="muted sm">No sizes listed for this shoe. Type the size off the box.</span>}
            <span className="bc-size-typed">
              <input className="input sm" value={typedSize} maxLength={20} aria-label="Type a size" placeholder="Size not listed?"
                disabled={!!product.codeCheck} onChange={(e) => setTypedSize(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTypedSize(); } }} />
              <button type="button" className="btn sm ghost" disabled={!typedSize.trim() || !!product.codeCheck} onClick={addTypedSize}>Add size</button>
            </span>
            {sizes.length > 1 && (
              <p className="muted xs bc-sizes-note">
                {sizes.length} sizes selected — each goes on as its own line{shelfNum > 0 ? ` at ${money(shelfNum)}` : ''}, on ONE card to the desk, and they decide how many of each.
                {differing > 0 && shelfNum > 0 && ` ${differing} priced differently.`}
              </p>
            )}
          </div>

          <div className="bc-add-row">
            <label className="field">
              <span className="field-label">
                Price on the shelf{sizes.length > 1 ? <span className="muted xs"> · all {sizes.length} sizes</span> : null}
              </span>
              <PriceInput value={shelf} onChange={(e) => setShelf(e.target.value)} />
            </label>

          </div>

          {/* PREMIUM → the tip, straight away (2026-10-27: no "Propose a tip" step). The tip is
              optional and for this shoe only, per pair, on every size asked; left blank, the
              desk decides it. */}
          <div className="bc-premium">
            <label className="bc-check">
              <input type="checkbox" checked={fullBox} onChange={(e) => setFullBox(e.target.checked)} />
              <span>Full box? <span className="muted xs">· its own box, complete{sizes.length > 1 ? `, all ${sizes.length} sizes` : ''}</span></span>
            </label>
            <label className="bc-check">
              <input type="checkbox" checked={premium}
                onChange={(e) => { setPremium(e.target.checked); if (!e.target.checked) setTip(''); }} />
              <span>Premium shoe?</span>
            </label>
            {premium && (
              <label className="field bc-tip-field">
                <span className="field-label">Tip per pair <span className="muted xs">· optional, this shoe only{sizes.length > 1 ? `, all ${sizes.length} sizes` : ''}</span></span>
                <PriceInput value={tip} onChange={(e) => setTip(e.target.value)} aria-label="Tip per pair" />
                <span className="muted xs">{tipNum > 0 ? 'The desk approves or declines it with the pair.' : 'Leave it blank and the desk decides the tip.'}</span>
              </label>
            )}
          </div>

          {/* THE EXCEPTIONS, and only once there is a rule to except. A run of one shoe is
              usually one ticket price, so the field above covers it and this list stays
              out of the way; when the 12.5 and the 13 sit higher, they get typed here
              instead of going out as a second request at a second price.

              Blank means "the shelf price" rather than "free" — the placeholder shows
              what a blank box will actually send, because a row reading $0.00 next to a
              size is the kind of thing somebody fixes by typing a zero. */}
          {sizes.length > 1 && shelfNum > 0 && (
            <div className="bc-size-prices">
              <span className="field-label bc-size-prices-head">Different price on some sizes? Type it here.</span>
              <div className="bc-size-prices-grid">
                {sizes.map((sz) => (
                  <label key={sz} className="bc-size-price">
                    <span className="bc-size-price-sz">{showSize(sz)}</span>
                    <PriceInput
                      value={sizePrice[sz] ?? ''}
                      placeholder={shelfNum.toFixed(2)}
                      aria-label={`Price for size ${sz}`}
                      onChange={(e) => setSizePrice((cur) => ({ ...cur, [sz]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* HOW MANY THE SHOP HAS. The buyer still states no quantity to BUY — that is the
              decision being asked for — but "there are only two left" and "there is a
              wall of them" are different requests, and until now the approver setting a
              number could not tell them apart.

              Optional, and it says so. A buyer on a shop floor cannot always get a
              reliable count, and a required field would be answered with a guess the
              approver could not distinguish from a real number — which is worse than a
              blank, because a blank is honest. */}
          {!!product.sku && (
            <div className="bc-size-avail">
              <span className="field-label bc-size-avail-head">
                How many are in the store? <span className="muted xs">· optional, per size</span>
              </span>
              <div className="bc-size-prices-grid">
                {(sizes.length ? sizes : [null]).map((sz) => (
                  <label key={sz ?? '_'} className="bc-size-price">
                    <span className="bc-size-price-sz">{sz == null ? 'In store' : showSize(sz)}</span>
                    <input
                      className="input" type="number" min="1" max="999" inputMode="numeric"
                      placeholder="—"
                      aria-label={sz ? `Units in store for size ${sz}` : 'Units in store'}
                      value={sizeAvail[String(sz ?? '')] ?? ''}
                      onChange={(e) => setSizeAvail((cur) => ({ ...cur, [String(sz ?? '')]: e.target.value }))}
                    />
                  </label>
                ))}
              </div>
              <p className="muted xs bc-size-avail-note">
                {counted > 0
                  ? `The desk sees this beside each line when they decide how many to buy — ${counted} of ${(sizes.length || 1)} counted.`
                  : 'Leave it blank if you didn’t count — that reads as “not counted”, not as “none”.'}
              </p>
            </div>
          )}

          {/* One set of shots per SHOE, not per size. Sending a 7, an 8 and a 9 of the
              same pair is the ordinary case, and photographing it three times is work
              nobody does twice — so it hangs off the style code and every line carrying
              it shows the same photos. */}
          <div className="bc-shots">
            <div className="bc-shots-head">
              <span className={shots.length ? 'bc-covered sm' : 'bc-short sm'}>
                {shots.length
                  ? `${shots.length} photo${shots.length === 1 ? '' : 's'} of this shoe ✓`
                  : 'No photo of this shoe yet — one is required'}
              </span>
              <label className="btn sm ghost bc-shot-btn">
                {shooting ? 'Uploading…' : shots.length ? 'Add another' : 'Take a photo'}
                <input type="file" accept="image/*" capture="environment" hidden
                  disabled={shooting}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; shoot(f); }} />
              </label>
            </div>
            <p className="muted xs">
              Covers every size of {product.sku} on this request. The desk sees it beside each line.
            </p>
          </div>


          <div className="bc-add-actions">
            {/* ADDING IS ASKING. There is no separate "send for approval" any more: the
                buyer is in a shop and the desk should be able to answer while the shoe
                is still on the shelf. The photo is required BEFORE this, because it is
                what the approver decides on. */}
            <button type="button" className="btn primary"
              disabled={busy === 'add' || !sizes.length || !(shelfNum > 0) || !shots.length || !!product.codeCheck}
              onClick={add}>
              {busy === 'add'
                ? 'Sending…'
                : sizes.length > 1 ? `Ask about ${sizes.length} sizes` : 'Ask the desk about this'}
            </button>
            <span className="muted sm">
              {!sizes.length
                ? 'Pick a size. The price, payout and profit all depend on it.'
                : !shots.length
                ? 'Take a photo of the shoe first — it is what the desk decides on.'
                : !(shelfNum > 0)
                  ? 'Type the price on the shelf ticket.'
                  : 'Goes straight to the desk. They price it, decide, and say how many to buy.'}
            </span>
          </div>
        </div>
      )}

      {showCam && (
        <Suspense fallback={<p className="muted">Loading camera…</p>}>
          <CameraScanner mode="rescale" onClose={() => setShowCam(false)}
            onDetected={(c) => { setShowCam(false); routeScan(c); }} />
        </Suspense>
      )}
    </section>
  );
}
