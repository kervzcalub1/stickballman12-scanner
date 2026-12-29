// Payout Calculator — "should I buy this pair?", answered standing in the store.
//
// Three steps down the page: what it costs at the register (the discount stack), what
// each platform pays out after its fees, and the buy call that falls out of the two.
// Nothing is saved — it never touches inventory; it's a scratchpad with the right math
// in it. Admin + warehouse + PH. See docs/context/payout-calculator.md.
//
// The one thing it fetches: tapping a size pulls that size's LIVE prices from BOTH
// markets in one call (api/payout/quote.js) — Alias, and StockX via its official
// Public API — so the sale prices fill themselves instead of being typed off another
// app. StockX is optional: with no StockX credentials on the server that column just
// stays manual, and the Alias half still works.
//
// The other thing it reads: SUPPLIER PRESETS (api/payout/presets.js) — the fixed cost
// stack a given supplier buys at (tip fee, shipping, sales tax, gift-card discount).
// Those live in the DATABASE, not in prefs, because a supplier's tip fee is a fact
// about the supplier rather than about the phone it was typed on.
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { TopBar, ShoeThumb, NumField, FormModal } from '../components/common.jsx';
import { BatchAnalysis } from '../components/BatchAnalysis.jsx';
import { PlatformBySize, ownStockOf } from '../components/PlatformBySize.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { loadPrefs, savePrefs } from '../prefs.js';
import { useAdvisorContext } from '../lib/advisorContext.js';
import { useCriteria } from '../lib/useCriteria.js';
import { estDate } from '../lib/format.js';
import { hasPriv } from '../lib/constants.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { PAYOUT_HELP, PAYOUT_SUPPLIER_HELP, payoutHelpKey, payoutTour, payoutSupplierTour } from '../lib/help/payout.js';

// The camera is only loaded when someone opens it (it pulls the barcode decoder in with it).
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
// A barcode off the box: all digits — 12–14 of them (UPC-A, EAN-13, GTIN-14).
// 8 digits is the short form the camera also reads (EAN-8, UPC-E). Only digits (a scanner or a person
// may put spaces between them): anything with a dash or a letter is a STYLE CODE — Puma's "408719-02"
// and Nike's "315121-115" are all digits and a dash, and must go to the style-code search.
const upcOf = (raw) => { const d = String(raw || '').trim().replace(/\s+/g, ''); return /^(?:\d{8}|\d{12,14})$/.test(d) ? d : ''; };
const sizeSame = (a, b) => String(a ?? '').replace(/\s+/g, '').toUpperCase() === String(b ?? '').replace(/\s+/g, '').toUpperCase();
import {
  calcCostBreakdown, calcPayout, dealVerdict, DEFAULT_FEE_PCT, PLATFORMS, LIQUIDITY,
  CRITERIA_LIMITS, cleanCriteria, criteriaSentence, rankBySpeed, sales30Text, suggestQty, heldOf, buyRuleSentence,
} from '../lib/payout.js';

const money = (v) => `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Alias reports 0 for a size with no listing/offer/sale, so 0 reads as "no data" here.
const quoted = (v) => (v == null || Number(v) <= 0 ? null : Number(v));
const pct = (v) => `${Number(v || 0).toFixed(1)}%`;
// Rates people TYPE are quoted back exactly: a sales tax of 8.25% is not 8.3%, and a
// supplier chip that rounds the number it just filled in reads as a different number.
// pct() keeps its one decimal for the things we CALCULATE — ROI, margin, fees.
const ratePct = (v) => `${Number(Number(v || 0).toFixed(3))}%`;

const CALL_LABEL = { buy: 'Buy', watch: 'Watch', pass: 'Pass' };
const RISK_LABEL = { low: 'Low', medium: 'Medium', high: 'High', loss: 'Loss' };

// The market numbers a size can be priced at, in the order they answer "what would
// this actually sell for": the live ask first, then the bid, then what one last went
// for. Tapping one drops it into the Alias sale price.
const MARKET_COLS = [
  ['lowest_listing', 'Lowest ask'],
  ['highest_offer', 'Highest offer'],
  ['last_sold', 'Last sold'],
  ['global_indicator', 'Global indicator'],
];
// StockX's Public API gives both sides of the book plus two seller nudges — and NO
// last sale (there is no such field anywhere in their OpenAPI spec, however plainly
// stockx.com shows one). "Earn more" is the ask that maximises earnings; "sell faster"
// is the ask that becomes the lowest. Both are inclusive of duties and taxes.
const SX_MARKET_COLS = [
  ['lowest_ask', 'Lowest ask'],
  ['highest_bid', 'Highest bid'],
  ['earn_more', 'Earn more'],
  ['sell_faster', 'Sell faster'],
];

// A supplier preset carries the WHOLE register stack, not just the four numbers that
// differ between suppliers. Applying one that left store/promo/cashback alone would
// quietly carry the last store trip's discount into the next supplier's cost — the
// exact wrong-number-in-a-buy-call this screen exists to prevent.
//   · rate keys (RATE_KEYS) go to prefs.payoutRates, which persists per device
//   · amount keys (tip, shipping) are per-pair fields, which do not
const RATE_KEYS = ['taxPct', 'giftPct', 'storePct', 'promoPct', 'cashbackPct'];
const PRESET_FIELDS = [
  ['tipAmt', 'Tip fee', '$'],
  ['shippingAmt', 'Shipping', '$'],
  ['taxPct', 'Sales tax', '%'],
  ['giftPct', 'Gift card', '%'],
  ['storePct', 'Store discount', '%'],
  ['promoPct', 'Promo / birthday', '%'],
  ['cashbackPct', 'Cashback', '%'],
];
const BLANK_PRESET = { id: null, name: '', note: '', supplierUserId: '', supplierName: '', tipAmt: '', shippingAmt: '', taxPct: '', giftPct: '', storePct: '', promoPct: '', cashbackPct: '' };
// Empty box === 0, so a preset always states the whole stack. Compared numerically
// because '8.25' from the form and 8.25 from the server are the same fee.
const same = (a, b) => Number(a || 0) === Number(b || 0);

// One market strip — a row of tappable quotes that fill a platform's sale price.
function MarketStrip({ title, cols, row, onUse, note, activeValue }) {
  return (
    <div className="pc-market mt">
      <div className="pc-market-head muted sm">{title}</div>
      {note ? <div className="pc-market-note">{note}</div> : null}
      <div className="pc-market-grid">
        {cols.map(([key, label]) => {
          const v = quoted(row[key]);
          // Which number is actually being used. Derived from the sale price rather
          // than remembered, so it follows a tap, follows the auto-fill, and quietly
          // goes away the moment someone types a price of their own.
          const on = !!v && String(activeValue ?? '').trim() !== '' && Number(activeValue) === v;
          return (
            <button type="button" key={key} className={`pc-market-cell${on ? ' on' : ''}`} disabled={!v}
              aria-pressed={on} onClick={() => onUse(String(v))}>
              <span className="pc-market-label">{label}</span>
              <span className="pc-market-val">{v ? money(v) : '—'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BreakRow({ label, value, sign, bold }) {
  return (
    <tr className={bold ? 'pc-break-total' : ''}>
      <td>{label}</td>
      <td className={`pc-break-val${sign === '−' ? ' down' : sign === '+' ? ' up' : ''}`}>
        {sign || ''}{money(value)}
      </td>
    </tr>
  );
}

// The supplier editor. Its own overlay rather than <Modal>, whose children all land in
// a single flex row — this is a form, not a row of buttons.
//
// One list, one form, no separate "add" screen: the ＋ button just opens the same form
// with a blank preset, because "add Marcus" and "Chris charges $7 now" are the same
// job, done in the same aisle, on the same phone.
function PresetManager({ presets, onClose, onSaved, onDeleted, onSignOut }) {
  const [draft, setDraft] = useState(null);   // null = the list; otherwise the form
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [err, setErr] = useState('');
  // Supplier ACCOUNTS (users with role 'supplier'), for the link that decides who can
  // read this stack from their own sign-in. Same list the create-PO picker uses. It
  // failing is not fatal — the rest of the form still saves.
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    let live = true;
    api.poSuppliers()
      .then(({ suppliers }) => { if (live) setAccounts(suppliers || []); })
      .catch(() => { /* the link field just stays empty */ });
    return () => { live = false; };
  }, []);
  // The RECEIVING supplier names (the dropdown the warehouse picks at receiving). Linking
  // one here is what gives a shipment received without a PO its landed cost.
  const [recvNames, setRecvNames] = useState([]);
  useEffect(() => {
    let live = true;
    api.suppliers()
      .then(({ suppliers }) => { if (live) setRecvNames((suppliers || []).map((x) => (typeof x === 'string' ? x : x.name)).filter(Boolean)); })
      .catch(() => { /* the field just stays empty */ });
    return () => { live = false; };
  }, []);

  const field = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  // Escape backs out one level — the form first, then the overlay — the way <Modal>
  // does, so the two dialogs on this screen don't behave differently.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || busy) return;
      if (draft) setDraft(null); else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, busy, onClose]);

  async function save(e) {
    e?.preventDefault();
    if (!String(draft.name || '').trim()) { setErr('Give the supplier a name.'); return; }
    setBusy(true); setErr('');
    try {
      const { preset } = await api.payoutPresetSave(draft);
      onSaved(preset);
      setDraft(null);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      setErr(ex.message);
    } finally { setBusy(false); }
  }

  async function remove(p) {
    setBusy(true); setErr('');
    try {
      await api.payoutPresetDelete(p.id);
      onDeleted(p.id);
      setConfirmDel(null);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      setErr(ex.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <div className="modal pc-preset-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{draft ? (draft.id ? `Edit ${draft.name || 'supplier'}` : 'New supplier') : 'Suppliers'}</h3>
        <p className="modal-msg">
          {draft
            ? 'What this supplier costs on every pair. A blank box is zero — the preset states the whole stack.'
            : 'The cost stack each supplier buys at. Tap one on the calculator to fill Store cost in one go.'}
        </p>

        {!draft && (
          <div className="pc-preset-list">
            {presets.length === 0 && <p className="muted sm">No suppliers yet — add the first one.</p>}
            {presets.map((p) => (
              <div className="pc-preset-row" key={p.id}>
                <div className="pc-preset-row-main">
                  <span className="pc-preset-row-name">{p.name}</span>
                  <span className="muted sm">
                    tip {money(p.tipAmt)} · ship {money(p.shippingAmt)} · tax {ratePct(p.taxPct)} · gift {ratePct(p.giftPct)}
                    {p.storePct || p.promoPct || p.cashbackPct
                      ? ` · store ${ratePct(p.storePct)} · promo ${ratePct(p.promoPct)} · cashback ${ratePct(p.cashbackPct)}`
                      : ''}
                    {p.note ? ` · ${p.note}` : ''}
                  </span>
                  {p.supplierUserId && (
                    <span className="pc-preset-linked" title="This supplier signs in and sees this stack on their own Payout Calculator">
                      ⇄ signs in as {p.supplierUsername || `#${p.supplierUserId}`}
                    </span>
                  )}
                  {p.supplierName && (
                    <span className="pc-preset-linked" title="Shipments received from this supplier get their landed cost from this stack">
                      ⇢ receiving: {p.supplierName}
                    </span>
                  )}
                </div>
                <div className="pc-preset-row-acts">
                  <button type="button" className="btn ghost sm" disabled={busy}
                    onClick={() => { setErr(''); setDraft({ ...BLANK_PRESET, ...p }); }}>Edit</button>
                  <button type="button" className="btn ghost sm danger" disabled={busy}
                    onClick={() => { setErr(''); setConfirmDel(p); }}>Delete</button>
                </div>
                {confirmDel?.id === p.id && (
                  <div className="pc-preset-confirm">
                    <span>Delete {p.name}? Nothing else references it.</span>
                    <button type="button" className="btn danger sm" disabled={busy} onClick={() => remove(p)}>
                      {busy ? 'Deleting…' : 'Delete'}
                    </button>
                    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setConfirmDel(null)}>Keep</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {draft && (
          <form className="pc-preset-form" onSubmit={save}>
            <label className="pc-field">
              <span className="pc-field-label">Supplier</span>
              <input type="text" value={draft.name} maxLength={60} placeholder="e.g. Andrew"
                onChange={(e) => field('name', e.target.value)} />
            </label>
            <div className="pc-grid">
              <NumField label="Tip fee" prefix="$" value={draft.tipAmt} onChange={(v) => field('tipAmt', v)} placeholder="0.00" />
              <NumField label="Shipping" prefix="$" value={draft.shippingAmt} onChange={(v) => field('shippingAmt', v)} placeholder="0.00"
                hint="incl. box swap fee + labour" />
            </div>
            <div className="pc-grid">
              <NumField label="Sales tax" suffix="%" value={draft.taxPct} onChange={(v) => field('taxPct', v)} hint="0 for a no-tax state" />
              <NumField label="Gift card" suffix="%" value={draft.giftPct} onChange={(v) => field('giftPct', v)} />
            </div>
            <div className="pc-grid three">
              <NumField label="Store discount" suffix="%" value={draft.storePct} onChange={(v) => field('storePct', v)} />
              <NumField label="Promo" suffix="%" value={draft.promoPct} onChange={(v) => field('promoPct', v)} />
              <NumField label="Cashback" suffix="%" value={draft.cashbackPct} onChange={(v) => field('cashbackPct', v)} />
            </div>
            <label className="pc-field">
              <span className="pc-field-label">Note <span className="muted sm">optional</span></span>
              <input type="text" value={draft.note} maxLength={200} placeholder="e.g. No sales tax"
                onChange={(e) => field('note', e.target.value)} />
            </label>
            {/* The link is by ACCOUNT ID, not by matching the name above — rename
                either side and a name match would start showing one supplier another's
                costs. Linked is also the ONLY way a supplier sees this screen filled. */}
            <label className="pc-field">
              <span className="pc-field-label">Supplier sign-in <span className="muted sm">optional</span></span>
              <select value={draft.supplierUserId ?? ''} onChange={(e) => field('supplierUserId', e.target.value)}>
                <option value="">Not linked — staff only</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.username})</option>)}
              </select>
              <span className="muted sm">
                Linked, this supplier sees this stack — and only this one — on their own Payout Calculator. They can’t edit it.
              </span>
            </label>
            <label className="pc-field">
              <span className="pc-field-label">Receiving supplier <span className="muted sm">optional</span></span>
              <select value={draft.supplierName ?? ''} onChange={(e) => field('supplierName', e.target.value)}>
                <option value="">Not linked</option>
                {/* Keep a saved name selectable even if it has left the dropdown list. */}
                {[...new Set([...(draft.supplierName ? [draft.supplierName] : []), ...recvNames])]
                  .map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span className="muted sm">
                The name picked at receiving. A shipment from them turns each pair’s shelf price into its real cost with this stack
                (a PO shipment uses the sign-in link above first).
              </span>
            </label>
          </form>
        )}

        {err && <div className="error mt">{err}</div>}

        <div className="modal-actions">
          {draft ? (
            <>
              <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => { setDraft(null); setErr(''); }}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="btn" disabled={busy}
                onClick={() => { setErr(''); setDraft({ ...BLANK_PRESET }); }}>＋ New supplier</button>
              <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Done</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function PayoutCalculator({ user, onHome, onSignOut }) {
  // A SUPPLIER gets this screen too (they're the one in the shop). Two differences, and
  // the server enforces both independently — this flag only decides what's drawn:
  //   · the preset list they receive holds their own stack and nothing else, so there's
  //     no supplier row to pick BETWEEN; it applies itself,
  //   · and they can't edit it — their cost stack is an input to our buy call.
  const isSupplier = user?.role === 'supplier';

  // The shoe rides in the URL so a refresh (or a link to the person who asked) comes
  // back to the same pair. The money is NOT in the URL: a shared link that carries
  // someone else's cost basis around is a leak, not a convenience.
  const [skuInput, setSkuInput] = useQueryParam('sku');
  const [size, setSize] = useQueryParam('size');
  // Alias quotes two bases and they differ a lot — $120 vs $105 on FZ9033-102 size 11,
  // which is $13.51 of payout, i.e. the gap between a buy and a pass.
  //   · consigned  — Alias holds your stock. The daily-ops basis, and what every OTHER
  //                  pricing surface here defaults to (PH grid, Price Inquiry).
  //   · with_you   — you hold the pair and ship when it sells.
  // This screen defaults to **with_you** on purpose, unlike the rest of the app: the
  // person using it is standing in a shop deciding whether to buy a pair they will then
  // hold and ship themselves, so that is the basis that describes what actually happens
  // to the shoe. It also matches the numbers the floor already quotes each other. The
  // toggle is there because a consignment buy is still a real case.
  const [basis, setBasis] = useQueryParam('basis', 'with_you');
  // A refresh keeps `?size=` but the shoe is not looked up again, so that size has no chip, no
  // prices and no sales behind it: the card went on saying "reading our stock…" for a size nobody
  // can see (page-guide QA, 2026-12-28 EST). Dropped on open; the style code stays in the box.
  useEffect(() => { if (size) setSize(''); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const [product, setProduct] = useState(null);
  const [market, setMarket] = useState(null);     // Alias row for `size`, or { _empty: true }
  const [sx, setSx] = useState(null);            // { configured, row, error } for `size`
  const [pricing, setPricing] = useState(false);
  const [looking, setLooking] = useState(false);
  const [showCam, setShowCam] = useState(false);
  // What the last scan was and what it named — said under the box, so "did it read the right box?" has an answer.
  const [scanned, setScanned] = useState(null);     // { upc, size } | null
  const skuRef = useRef(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [error, setError] = useState('');

  // The RATES persist per device (prefs.js), the per-shoe amounts don't. Store %, tax
  // and cashback are the same all afternoon in one store — retyping them for every
  // pair is how a wrong number ends up in a buy call. Shelf price, coupon, tip and the
  // sale prices are per pair and start empty every time on purpose.
  const [prefs, setPrefs] = useState(loadPrefs);
  const rates = prefs.payoutRates || {};
  const setRate = (key, v) => setPrefs((p) => {
    const n = { ...p, payoutRates: { ...(p.payoutRates || {}), [key]: v } };
    savePrefs(n);
    return n;
  });

  const [shelfPrice, setShelfPrice] = useState('');
  const [couponAmt, setCouponAmt] = useState('');
  const [tipAmt, setTipAmt] = useState('');
  const [shippingAmt, setShippingAmt] = useState('');
  const [sale, setSale] = useState({ alias: '', stockx: '' });
  // Listing ABOVE the market. Per platform, like the fee beside it — a 10% markup over
  // Alias's ask is a different dollar amount from one over StockX's, and the two
  // platforms are routinely worked differently.
  //
  // Behind an explicit OFF/ON switch, because turning it on changes the CALL. A markup
  // is a price you hope to get, so it moving a Pass to a Buy has to be something someone
  // chose and can see they chose — never a side effect of a number left in a box.
  const [markupOn, setMarkupOn] = useState(false);
  const [markup, setMarkup] = useState({ alias: '', stockx: '' });
  const [feeOverride, setFeeOverride] = useState({ alias: '', stockx: '' });
  // Liquidity: measured if we have sales data, chosen if the buyer picked. `touched`
  // is what stops a measured value from stomping a deliberate choice — someone who
  // knows this shoe is about to drop can say "daily" and keep it.
  const [liquidity, setLiquidity] = useState('');
  const [liquidityTouched, setLiquidityTouchedState] = useState(false);
  // Also as a ref, read by the quote when it lands: "did the person pick the liquidity themselves?"
  // has to be answered as of THAT moment — not as of the render that started the quote, which is
  // wrong both ways on a scan (it still sees the previous shoe's pick, and misses one made since).
  const liquidityTouchedRef = useRef(false);
  const setLiquidityTouched = (v) => { liquidityTouchedRef.current = v; setLiquidityTouchedState(v); };
  const [velocity, setVelocity] = useState(null);   // { sold_30d, per_week, liquidity, … }
  // MARKET sales of the size on screen (Alias/GOAT recent sales, T-1427): undefined = not asked
  // yet (no size picked), null = asked and unreadable, else the summary. Distinct from `velocity`
  // above, which is how fast WE sell the style.
  const [mktSales, setMktSales] = useState(undefined);
  // The purchasing criteria in force (app_settings, admin-edited) — live: a change made on
  // another screen re-judges the pair on this one.
  const [criteria, criteriaInfo, setCriteriaNow, criteriaReady] = useCriteria({ onSignOut });
  const [editCriteria, setEditCriteria] = useState(false);
  // The "?" guide: where the pasted list stands ('' · 'review' · 'results'), and a counter that
  // closes the guide when a scan arrives under it.
  const [listStage, setListStage] = useState('');
  const [guideShut, setGuideShut] = useState(0);
  // Each size tap / lookup / clear takes the next number; an answer that comes back for an older
  // one is dropped. Without it a slow reply for size 9 lands under "size 10" — and now decides a buy.
  const quoteSeq = useRef(0);
  // The size whose last price read FAILED. A tap on it reads again: without this the tap took the
  // "un-pick" branch, while the red line says "tap the size again" (Codex QA, 2026-12-28 EST).
  const failedSize = useRef('');
  const criteriaReadyRef = useRef(false);
  criteriaReadyRef.current = criteriaReady;

  // Supplier presets — the fixed cost stack a given supplier buys at. These live in the
  // DATABASE, unlike the rates above: a supplier's tip fee is a fact about the supplier,
  // not about this phone, so the buyer on the floor and whoever checks the maths later
  // must read the same one. `presetId` is only a label for what was applied — every
  // field stays editable afterwards.
  const [presets, setPresets] = useState([]);
  const [presetId, setPresetId] = useState(null);
  const [manageOpen, setManageOpen] = useState(false);
  // 'loading' | 'ok' | 'failed'. A list that was NOT read is not an empty list (page-guide QA,
  // 2026-12-28 EST): a supplier was told "No cost stack set up for you yet", and staff were
  // offered "＋ Add a supplier", when the read had simply failed.
  const [presetsState, setPresetsState] = useState('loading');
  const presetsAlive = useRef(true);
  // What the stack's boxes held when a read failed. A supplier who typed their numbers since then
  // keeps them: "↻ Try again" loads the list and does not put the saved stack over their typing.
  const stackAtFail = useRef(null);
  const stackNow = () => JSON.stringify([tipAmt, shippingAmt, ...RATE_KEYS.map((k) => String(rates[k] ?? ''))]);
  async function loadPresets({ retry = false } = {}) {
    const untouched = !retry || stackAtFail.current === null || stackAtFail.current === stackNow();
    setPresetsState('loading');
    try {
      const { presets: list } = await api.payoutPresets();
      if (!presetsAlive.current) return;
      setPresets(list || []);
      setPresetsState('ok');
      // A supplier's list is their own stack. Nobody should have to tap their own
      // name to get the numbers they always buy at — so it applies itself, once, on
      // load. Still fully editable afterwards: the coupon and the shelf price change
      // per pair, and a one-off promo shouldn't need a call to the office.
      if (isSupplier && (list || []).length === 1 && untouched) applyPreset(list[0], { toggle: false });
    } catch (e) {
      // A preset list that won't load must not break the calculator: every number it
      // fills is typeable by hand, which is how this screen worked before presets existed.
      if (e.unauthorized) return onSignOut();
      if (presetsAlive.current) { if (stackAtFail.current === null || untouched) stackAtFail.current = stackNow(); setPresetsState('failed'); }
    }
  }
  useEffect(() => {
    presetsAlive.current = true;
    loadPresets();
    return () => { presetsAlive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Live (docs/context/live-updates.md): the office changing a supplier's stack updates the
  // list here. Only the LIST — nothing is re-applied to the numbers on screen; if the
  // applied preset moved, the chip reads "edited", which is then the truth. Held while the
  // manager is open (it saves and reloads on its own).
  useLive(['payout_presets'], async () => {
    const { presets: list } = await api.payoutPresets();
    const next = list || [];
    setPresets((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    setPresetsState('ok');
  }, { mount: false, paused: manageOpen });

  const activePreset = presets.find((p) => p.id === presetId) || null;
  // Derived, never a flag: the moment a number diverges from the supplier the chip
  // claims, the chip has to stop claiming it.
  const presetEdited = !!activePreset && (
    !same(tipAmt, activePreset.tipAmt)
    || !same(shippingAmt, activePreset.shippingAmt)
    || RATE_KEYS.some((k) => !same(rates[k], activePreset[k]))
  );

  // Applying replaces the WHOLE register stack in one write — the rates into prefs
  // (which persist per device), tip and shipping into the per-pair fields (which don't).
  // Tapping the applied supplier again drops the label but LEAVES the numbers: they're
  // what you're about to buy at, and zeroing them mid-decision would be worse.
  // `toggle:false` is how a just-edited preset re-applies itself: presetId is still the
  // stale value in that render, so the toggle would read it as a second tap and turn the
  // supplier off instead of taking its new numbers.
  function applyPreset(p, { toggle = true } = {}) {
    if (toggle && presetId === p.id) { setPresetId(null); return; }
    setPrefs((prev) => {
      const next = { ...prev, payoutRates: { ...(prev.payoutRates || {}) } };
      for (const k of RATE_KEYS) next.payoutRates[k] = String(p[k] ?? 0);
      savePrefs(next);
      return next;
    });
    setTipAmt(String(p.tipAmt ?? ''));
    setShippingAmt(String(p.shippingAmt ?? ''));
    setPresetId(p.id);
  }


  const breakdown = useMemo(() => calcCostBreakdown({
    shelfPrice,
    storePct: rates.storePct, promoPct: rates.promoPct, giftPct: rates.giftPct,
    couponAmt, cashbackPct: rates.cashbackPct, taxPct: rates.taxPct,
    tipAmt, shippingAmt,
  }), [shelfPrice, rates.storePct, rates.promoPct, rates.giftPct, couponAmt,
    rates.cashbackPct, rates.taxPct, tipAmt, shippingAmt]);

  // A blank fee box means "use the default", not "0% fees" — which would quietly
  // inflate every payout on the screen.
  const feeFor = (key) => (String(feeOverride[key] ?? '').trim() === ''
    ? DEFAULT_FEE_PCT[key]
    : Number(feeOverride[key]));

  // Held as one object so the per-size table only recomputes when a fee actually moves.
  const fees = useMemo(
    () => ({ alias: feeFor('alias'), stockx: feeFor('stockx') }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feeOverride.alias, feeOverride.stockx],
  );

  const markupFor = (key) => (!markupOn || String(markup[key] ?? '').trim() === '' ? 0 : Number(markup[key]));
  const payouts = useMemo(
    () => PLATFORMS.map((p) => calcPayout(p.key, sale[p.key], breakdown.finalCost, feeFor(p.key), markupFor(p.key))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sale.alias, sale.stockx, breakdown.finalCost, feeOverride.alias, feeOverride.stockx, markup.alias, markup.stockx, markupOn],
  );
  // The SAME payouts with no markup. Kept whether or not the switch is on, because the
  // interesting question isn't "what does the markup pay" — it's whether the markup is
  // what turned this into a buy. You can only answer that by holding both.
  const marketPayouts = useMemo(
    () => PLATFORMS.map((p) => calcPayout(p.key, sale[p.key], breakdown.finalCost, feeFor(p.key))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sale.alias, sale.stockx, breakdown.finalCost, feeOverride.alias, feeOverride.stockx],
  );
  const anyMarkup = PLATFORMS.some((p) => markupFor(p.key) > 0);
  // With the switch ON the call is made on the marked-up prices — that's the whole
  // point of turning it on. `marketVerdict` is what the same pair would be called at
  // the market price, and the gap between the two is what gets shouted about below.
  // The purchasing criteria judge it. Market sales are per SIZE, so they are known only for a
  // size that was picked AND read. Anything else — no size (prices typed by hand), a read still
  // in flight, a read that failed — is "unknown", and with the sales criterion on, unknown is
  // never a green light: the money shows, the call waits at Watch.
  const salesKnown = !!size && mktSales !== undefined && mktSales !== null;
  const judge = useMemo(
    () => ({ criteria, market: salesKnown ? mktSales : null }),
    [criteria, salesKnown, mktSales],
  );
  // Until the saved rule has been read, the defaults in hand may be looser than the owner's: a
  // Buy is held at Watch and says why, rather than green-lighting under a rule nobody set.
  const hold = (v) => (v && !criteriaReady && v.call === 'buy'
    ? { ...v, call: 'watch', note: `${v.note} The purchasing criteria haven’t loaded yet, so this isn’t a green light — it re-checks by itself.` }
    : v);
  const verdict = useMemo(
    () => hold(dealVerdict(payouts, breakdown.finalCost, liquidity, judge)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payouts, breakdown.finalCost, liquidity, judge, criteriaReady],
  );
  const marketVerdict = useMemo(
    () => hold(dealVerdict(marketPayouts, breakdown.finalCost, liquidity, judge)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [marketPayouts, breakdown.finalCost, liquidity, judge, criteriaReady],
  );
  // The case worth interrupting someone over: the markup is the ONLY reason this reads
  // the way it does. Comparing the calls, not the profits — a markup always moves the
  // profit, and a note that fires every time is a note nobody reads.
  const markupMovedCall = !!(anyMarkup && verdict && marketVerdict && verdict.call !== marketVerdict.call);

  // HOW FAST THIS SIZE SELLS, AND HOW MANY TO BUY (Alex, 2026-12-10). The size's own market
  // sales are the ones the call above was judged on (`mktSales`); where it stands among the
  // other sizes comes from the quick view's read of the whole run (`runSales`).
  const [runSales, setRunSales] = useState(null);
  // What we already have of each size — the quick view's read of Shopify + supplier orders.
  const [runStock, setRunStock] = useState(null);
  const own = useMemo(() => (size ? ownStockOf(runStock, size) : null), [runStock, size]);
  const speedRank = useMemo(() => {
    if (!size || !runSales) return null;
    // This size's own read is the newer of the two — rank it with that.
    return rankBySpeed({ ...runSales, ...(salesKnown ? { [String(size)]: mktSales } : {}) }).get(String(size)) || null;
  }, [size, runSales, salesKnown, mktSales]);
  const suggested = useMemo(
    () => {
      if (!verdict) return null;
      // Sales not read: the call is held at Watch for that reason alone. Say "not known" for a
      // pair that makes the money (judged without the sales), rather than "none".
      const call = salesKnown ? verdict.call : (criteriaReady ? dealVerdict(payouts, breakdown.finalCost, liquidity, { criteria })?.call : verdict.call);
      // runStock: null = the quick view has not answered yet (no number until it has) ·
      // false = this server does not read our stock · else what we hold of the size.
      const held = !size || runStock === false ? undefined : runStock == null ? null : heldOf(own);
      return suggestQty(call, salesKnown ? mktSales : null, criteria, held);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [verdict, salesKnown, mktSales, criteria, criteriaReady, payouts, breakdown.finalCost, liquidity, size, runStock, own],
  );

  // What is in the box is either a STYLE CODE (typed, or scanned off the label) or a UPC — the
  // barcode on the shoe box, from a handheld scanner (it types the digits and presses Enter) or
  // the camera. A UPC names one shoe AND one size, so it fills both and prices the pair straight
  // away (Alex, 2026-12-04: "if we scan the UPC, we get the SKU and the size also").
  async function lookUp(e, override, { fromCamera = false } = {}) {
    e?.preventDefault();
    const typed = String(override ?? skuInput ?? '').trim();
    if (!typed) return;
    const upc = upcOf(typed);
    setLooking(true); setError(''); setNotConfigured(false); setProduct(null); setMarket(null);
    quoteSeq.current++; setPricing(false); failedSize.current = '';
    setVelocity(null); setLiquidityTouched(false); setMktSales(undefined); setScanned(null);
    // Drop the selected size too. It belonged to the previous shoe: leaving it set left a
    // chip highlighted with no market behind it, and tapping that chip DESELECTED it
    // instead of pricing it — the one action a highlighted size invites.
    // …and the sale prices that size filled in (page-guide QA, 2026-12-28 EST): left in the boxes
    // they went on judging the NEXT shoe, under its name. Prices typed with no size picked stay.
    if (size) setSale({ alias: '', stockx: '' });
    setSize(''); setSx(null);
    const mine = quoteSeq.current;
    try {
      if (upc) {
        const { product: p0 } = await api.searchUpc(upc);
        if (mine !== quoteSeq.current) return;           // another scan or a Clear came first
        if (!p0?.sku) { setError(`No shoe found for UPC ${upc}. Type the style code off the box label instead.`); return; }
        // The size the UPC names (`scannedSize` — the resolver's field), as the catalogue's own chip
        // spells it; a size the catalogue does not list is still the size on this box, so it gets a
        // chip of its own.
        const list = (p0.sizes || []).map((x) => String(typeof x === 'string' ? x : (x?.size ?? x?.label ?? '')));
        const read = p0.scannedSize ?? p0.size ?? '';
        const named = read ? (list.find((l) => sizeSame(l, read)) || String(read)) : '';
        const p = named && !list.some((l) => sizeSame(l, named)) ? { ...p0, sizes: [named, ...(p0.sizes || [])] } : p0;
        setProduct(p); setSkuInput(p.sku); setScanned({ upc, size: named });
        if (named) await tapSize(named, undefined, { product: p, force: true });
        return;
      }
      const { product: p } = await api.searchSku(typed);
      if (mine !== quoteSeq.current) return;
      setProduct(p);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      if (mine === quoteSeq.current) setError(upc && /not found|no product|404/i.test(err.message || '')
        ? `No shoe found for UPC ${upc}. Type the style code off the box label instead.` : err.message);
    } finally {
      setLooking(false);
      // Ready for the next box: a handheld scanner types over what is selected.
      // (Not after a CAMERA scan: on a phone, focusing the box throws the keyboard up over the result.)
      // And only when the person is still AT the box: if they have moved on to the shelf price while
      // the quote was out, the next keys they press belong there.
      if (upc && !fromCamera) setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body || at === skuRef.current) { skuRef.current?.focus(); skuRef.current?.select(); }
      }, 0);
    }
  }

  // Tap a size → live Alias prices for that size. Tapping the priced size again drops
  // it, so a mis-tap costs nothing but the call already made.
  // `basisOverride` lets the basis toggle re-price the size already on screen without
  // waiting for the state update to land.
  // `product` / `force`: a UPC scan prices its size in the same breath as it sets the shoe, before
  // the new product is in state — and a second scan of the same box must price it again, not untick it.
  async function tapSize(sz, basisOverride, { salesOnly = false, product: shoe = product, force = false } = {}) {
    const nextBasis = basisOverride || basis;
    const seq = ++quoteSeq.current;
    if (salesOnly) return readAgain(sz, nextBasis, seq);
    if (!basisOverride && !force && String(sz) === String(size) && failedSize.current !== String(sz)) { setSize(''); setMarket(null); setSx(null); setMktSales(undefined); return; }
    setSize(String(sz)); setMarket(null); setSx(null); setMktSales(undefined); setError(''); setNotConfigured(false);
    failedSize.current = '';
    if (!shoe?.sku) return;
    setPricing(true);
    try {
      const res = await api.payoutQuote(shoe.sku, [String(sz)], nextBasis === 'consigned');
      if (seq !== quoteSeq.current) return;      // a newer tap / lookup / clear owns the screen now
      // StockX is read first and independently: Alias being unconfigured must not
      // hide a StockX quote we did get, and vice versa.
      // Per style, not per size — it rides beside the results.
      setVelocity(res.velocity || null);
      // This size's sales on the market — null when it couldn't be read (never "no sales").
      // (A server that sends no `marketSales` at all did not look: not judged, rather than "unreadable".)
      setMktSales(res.marketSales ? (res.marketSales[String(sz)] ?? null) : undefined);
      // The quote carries the rule in force on the server. Used ONLY while this screen has not
      // read the setting itself (slow or failed read): once it has, its own live copy is newer
      // than a quote that set off before an admin's change.
      if (res.criteria && !criteriaReadyRef.current) setCriteriaNow(res.criteria);
      // "Try again" on unreadable sales re-reads the DEMAND only: the prices on screen — typed,
      // or picked from the strip — are what the person is evaluating and are left alone.
      if (res.velocity?.liquidity && res.velocity.sold > 0 && !liquidityTouchedRef.current) {
        setLiquidity(res.velocity.liquidity);
      }
      const sxHit = res.stockx?.results?.[0] || null;
      setSx({
        configured: !!res.stockx?.configured,
        row: sxHit,
        error: res.stockx?.error || '',
      });
      const aliasHit = res.results?.[0] || null;
      // **Lowest ask fills the sale price, per platform, without a tap.** It's the first
      // column for a reason — it's what the pair actually sells for — and needing a tap
      // before any verdict appeared meant the screen looked like it had no opinion.
      // Each platform fills from ITS OWN ask; the other three cells are still one tap
      // away, and typing over it wins.
      //
      // Overwriting on every fetch is deliberate: a fetch only happens on a new SIZE or
      // a basis switch, and both make the previous number a statement about a different
      // thing. (Basis switching already re-prices for exactly this reason.)
      setSale({
        alias: quoted(aliasHit?.lowest_listing) ? String(quoted(aliasHit.lowest_listing)) : '',
        stockx: quoted(sxHit?.lowest_ask) ? String(quoted(sxHit.lowest_ask)) : '',
      });
      if (!res.configured) { setNotConfigured(true); return; }
      setMarket(aliasHit || { size: String(sz), _empty: true });
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // The prices in the boxes belong to the size (or the basis) that was on screen before: left
      // there, they judged THIS size after a read that failed (page-guide QA, 2026-12-28 EST).
      if (seq === quoteSeq.current) { failedSize.current = String(sz); setSale({ alias: '', stockx: '' }); setError(`${err.message} The prices of size ${sz} were not read. Tap the size again, or type the sale price below.`); }
    } finally { if (seq === quoteSeq.current) setPricing(false); }
  }

  // The demand alone, for the size already on screen (the unreadable-sales "Try again").
  async function readAgain(sz, nextBasis, seq) {
    if (!product?.sku) return;
    setPricing(true); setError('');   // a red line from the last try does not stay over a read that works
    try {
      const res = await api.payoutQuote(product.sku, [String(sz)], nextBasis === 'consigned');
      if (seq !== quoteSeq.current) return;
      setMktSales(res.marketSales ? (res.marketSales[String(sz)] ?? null) : undefined);
      if (res.criteria && !criteriaReadyRef.current) setCriteriaNow(res.criteria);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      if (seq === quoteSeq.current) setError(err.message);
    } finally { if (seq === quoteSeq.current) setPricing(false); }
  }

  // Switching basis re-prices whatever size is on screen — leaving the old number under
  // a new label would be worse than showing nothing.
  function changeBasis(next) {
    if (next === basis) return;
    setBasis(next);
    if (size && product?.sku) tapSize(size, next);
  }

  function resetPair() {
    setShelfPrice(''); setCouponAmt(''); setTipAmt(''); setShippingAmt('');
    setSale({ alias: '', stockx: '' }); setFeeOverride({ alias: '', stockx: '' });
    setMarkup({ alias: '', stockx: '' }); setMarkupOn(false);
    quoteSeq.current++; setPricing(false); failedSize.current = '';
    setLiquidity(''); setLiquidityTouched(false); setVelocity(null); setMktSales(undefined);
    setMarket(null); setSx(null); setSize(''); setProduct(null); setSkuInput(''); setScanned(null); setShowCam(false);
    setError(''); setNotConfigured(false);
    // The rates survive Clear (they're the store trip), but tip and shipping don't — so
    // the stack no longer IS the supplier's, and the chip must stop saying it is.
    setPresetId(null);
  }

  const sizes = product?.sizes || [];
  // For the per-size table: every size, no cost of its own — the Store cost step's
  // final cost applies to whichever size you pick up.
  const sizeRows = useMemo(() => sizes.map((size) => ({ size })), [sizes]);
  const hasMarket = market && !market._empty;
  const sxRow = sx?.row || null;
  // "Measured" only while it still matches the data — the moment someone overrides it,
  // the number on screen is theirs. The evidence line still shows (what the shoe did is
  // true either way); this flag is what tells the advisor whose call the band is.
  const measured = !!velocity && velocity.sold > 0 && !liquidityTouched && liquidity === velocity.liquidity;

  // Publish what this screen is showing, so the app-wide advisor (the floating button)
  // can answer about the pair in front of you. Rebuilt whenever the numbers change, so a
  // question typed after editing a cost is answered against the new one.
  useAdvisorContext(() => ({
    page: 'the Payout Calculator',
    sku: product?.sku || null,
    name: product?.name || null,
    size: size || null,
    basis,
    supplier: activePreset ? `${activePreset.name}${presetEdited ? ' (stack edited by hand)' : ''}` : null,
    cost: {
      shelf: shelfPrice, storePct: rates.storePct, promoPct: rates.promoPct,
      giftPct: rates.giftPct, couponAmt, cashbackPct: rates.cashbackPct,
      taxPct: rates.taxPct, tipAmt, shippingAmt, finalCost: breakdown.finalCost,
    },
    payouts: payouts.map((p) => ({
      label: p.label, salePrice: p.salePrice, feePct: p.feePct,
      // Named so the advisor can't read a marked-up payout as the market's answer.
      markupPct: p.markupPct || undefined,
      listedPrice: p.markupPct ? p.listedPrice : undefined,
      payout: p.payout, profit: p.profit, roi: p.roi,
    })),
    verdictJudgedAt: anyMarkup ? 'the MARKED-UP price, because the markup switch is on' : undefined,
    // So the advisor can make the same point the panel does, if asked.
    markupMovedTheCall: markupMovedCall
      ? `Without the markup this would be a ${CALL_LABEL[marketVerdict.call]} at ${money(marketVerdict.best.profit)} a pair.`
      : undefined,
    market: {
      alias: hasMarket ? MARKET_COLS.map(([k, l]) => `${l} ${quoted(market[k]) ? money(quoted(market[k])) : '—'}`).join(', ') : null,
      stockx: sxRow ? SX_MARKET_COLS.map(([k, l]) => `${l} ${quoted(sxRow[k]) ? money(quoted(sxRow[k])) : '—'}`).join(', ') : null,
    },
    liquidity,
    // Without this he'd cheerfully argue with a figure that came from the same table he
    // reads — "you've marked it weekly, but…" is only useful against a human guess.
    liquiditySource: measured ? 'measured from Shopify sales, all channels' : (liquidity ? 'chosen by the buyer' : 'not set'),
    salesVelocity: velocity && velocity.sold > 0
      ? `${velocity.sold} sold in ${velocity.days} days (${Object.entries(velocity.channels || {}).map(([c, n]) => `${c} ${n}`).join(', ')}), ${velocity.per_week}/week`
      : null,
    marketSales: mktSales
      ? `size ${size} on GOAT/Alias: ${mktSales.sold_30d}${mktSales.capped ? '+' : ''} sold in 30 days, about ${mktSales.per_week}/week and ${mktSales.per_month}/month over ${mktSales.avg_days} days${mktSales.avg_30d ? `, average sold price ${money(mktSales.avg_30d)}` : ''}`
      : (size && mktSales === null ? 'could not be read for this size' : null),
    purchasingCriteria: `${criteriaSentence(criteria)} — a Buy needs all of them`,
    sizeSpeed: speedRank && speedRank.of > 1 ? `size ${size} is #${speedRank.rank} fastest selling of ${speedRank.of} sizes (${sales30Text(mktSales)} sold in 30 days on GOAT/Alias)` : undefined,
    ownStock: own && (own.shop || own.inc) ? `size ${size}: ${own.shop ? `${own.shop.qty} for sale on Shopify` : 'Shopify not read'}; ${own.inc ? `${own.inc.transit} in transit (suppliers + online orders, not scanned in)${own.inc.ordered ? `, ${own.inc.ordered} bought and not shipped` : ''}${own.inc.approved ? `, ${own.inc.approved} approved to buy` : ''}` : 'orders not read'}` : undefined,
    suggestedBuy: suggested?.state === 'ok' ? `${suggested.qty} pair(s) of size ${size} — ${buyRuleSentence(criteria)}` : suggested && suggested.state !== 'off' && suggested.state !== 'unknown' ? 'none for this size' : undefined,
    verdict: verdict
      ? `${CALL_LABEL[verdict.call]} — best on ${verdict.best.label}, profit ${money(verdict.best.profit)}, ROI ${pct(verdict.best.roi)}, risk ${RISK_LABEL[verdict.risk]}`
      : 'not enough entered for a call yet',
  }), [product, size, basis, shelfPrice, couponAmt, tipAmt, shippingAmt, liquidity,
    breakdown.finalCost, payouts, market, sxRow, rates, velocity, measured,
    activePreset, presetEdited, mktSales, criteria, speedRank, suggested, own]);

  return (
    <div className="app">
      <TopBar title="Payout Calculator" onHome={onHome} onSignOut={onSignOut} />

      <div className="card">
        <div className="pc-head">
          <p className="muted sm">
            What a pair costs at the register, what each store pays out after fees, and whether that’s a buy.
            Nothing here is saved — it never touches inventory.
          </p>
          <button type="button" className="btn ghost sm" onClick={resetPair}>Clear</button>
        </div>

        {/* 1 — the shoe (optional: the maths works with a typed sale price alone) */}
        <h3 className="pc-h">Shoe <span className="muted sm">optional — fills the sale prices for you</span></h3>
        <form className="pi-lookup pc-lookup" onSubmit={lookUp}>
          <input
            ref={skuRef} className="pi-sku-input" type="text" inputMode="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            placeholder="Scan the box UPC, or enter a SKU (e.g. DZ5485-612)" value={skuInput} aria-label="UPC or SKU"
            onChange={(e) => setSkuInput(e.target.value)} disabled={looking} />
          <button type="submit" className="btn" disabled={looking || !String(skuInput || '').trim()}>
            <Icon name="eye" /> {looking ? 'Looking…' : 'Look up'}
          </button>
          <button type="button" className="btn ghost" aria-pressed={showCam} disabled={looking} onClick={() => setShowCam((v) => !v)}>
            <Icon name="camera" /> {showCam ? 'Close camera' : 'Scan'}
          </button>
        </form>
        <p className="muted xs pc-scan-hint">Scanning the barcode on the box fills the shoe <b>and its size</b>, and prices it. A handheld scanner works in the box above; <b>Scan</b> uses the camera.</p>
        {showCam && (
          <Suspense fallback={<p className="muted sm">Loading camera…</p>}>
            <CameraScanner mode="product" onClose={() => setShowCam(false)}
              onDetected={(code) => { setShowCam(false); setSkuInput(String(code || '').trim()); lookUp(null, code, { fromCamera: true }); }} />
          </Suspense>
        )}
        {scanned && product && (
          <p className="pc-scanned" role="status">
            Scanned UPC <b>{scanned.upc}</b> → <b>{product.sku}</b>{scanned.size ? <> · size <b>{scanned.size}</b></>
              : <> · <span className="pc-scanned-warn">{sizes.length ? 'the barcode did not say the size — tap it below' : 'the barcode did not say the size and no sizes are listed for this shoe — type the sale price below'}</span></>}
          </p>
        )}

        {error && <div className="error mt" role="alert" data-testid="pc-error">{error}</div>}
        {notConfigured && <div className="notice mt" data-testid="pc-no-alias">Alias pricing isn’t configured on the server, so live prices can’t be fetched. Type the sale price instead.</div>}

        {product && (
          <div className="pi-product mt">
            <ShoeThumb url={product.image} size={52} />
            <div className="pi-product-info">
              <div className="pi-product-name">{product.name || '—'}</div>
              <div className="muted sm">
                <span className="pi-product-sku">{product.sku || '—'}</span>
                {product.colorway ? <span> · {product.colorway}</span> : null}
              </div>
            </div>
          </div>
        )}

        {product && sizes.length > 0 && (
          <div className="pi-sizes mt">
            <div className="pc-basis">
              <span className="pc-field-label">Alias pricing basis</span>
              <div className="seg sm">
                <button type="button" className={`seg-btn ${basis === 'with_you' ? 'on' : ''}`}
                  aria-pressed={basis === 'with_you'} onClick={() => changeBasis('with_you')}>With You</button>
                <button type="button" className={`seg-btn ${basis === 'consigned' ? 'on' : ''}`}
                  aria-pressed={basis === 'consigned'} onClick={() => changeBasis('consigned')}>Consigned</button>
              </div>
              <span className="muted sm">
                {basis === 'with_you' ? 'You hold the pair and ship it when it sells' : 'Alias holds your stock (the basis the PH pages use)'}
              </span>
            </div>
            <div className="pi-sizes-head">
              <span className="pi-sizes-label">Tap the size you’re holding</span>
            </div>
            <div className="pi-sizegrid">
              {sizes.map((sz) => (
                <button type="button" key={sz}
                  className={`pi-chip ${String(sz) === String(size) ? (pricing ? 'loading' : 'on') : ''}`.trim()}
                  aria-pressed={String(sz) === String(size)} aria-busy={pricing && String(sz) === String(size)}
                  onClick={() => tapSize(sz)}>
                  {pricing && String(sz) === String(size) ? <span className="pi-chip-spin" aria-hidden="true" /> : null}
                  {sz}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 2 — what it costs at the register. Sits right under the SKU and the size (owner,
            2026-12-09): cost first, so every number under it — the call, the size table,
            the market, the payouts — already has it. */}
        <h3 className="pc-h">Store cost</h3>
        {/* Who's buying it. One tap fills the whole stack below — four numbers nobody
            should be retyping per pair, on a phone, in a shop. */}
        <div className="pc-preset-bar">
          <span className="pc-field-label">{isSupplier ? 'Your cost stack' : 'Supplier'}</span>
          <div className="pc-preset-chips">
            {presets.map((p) => (
              <button type="button" key={p.id}
                className={`pi-chip ${p.id === presetId ? 'on' : ''}`.trim()}
                aria-pressed={p.id === presetId}
                title={`tip ${money(p.tipAmt)} · shipping ${money(p.shippingAmt)} · tax ${ratePct(p.taxPct)} · gift card ${ratePct(p.giftPct)}`}
                onClick={() => applyPreset(p)}>{p.name}</button>
            ))}
            {/* Suppliers don't get Manage: their stack is what WE buy at through them,
                so it's the floor's number to change, not theirs. */}
            {!isSupplier && presetsState === 'ok' && (
              <button type="button" className="btn ghost sm" onClick={() => setManageOpen(true)}>
                {presets.length ? 'Manage' : '＋ Add a supplier'}
              </button>
            )}
          </div>
          {presetsState === 'failed' && (
            <span className="muted sm pc-preset-why" data-testid="pc-presets-error">
              {isSupplier ? 'Your cost stack was not loaded.' : 'The supplier list was not loaded.'}{' '}
              <button type="button" className="btn sm" onClick={() => loadPresets({ retry: true })}>↻ Try again</button>{' '}
              You can still type the numbers below.
            </span>
          )}
          {presetsState === 'loading' && <span className="muted sm pc-preset-why">{isSupplier ? 'Loading your cost stack…' : 'Loading the suppliers…'}</span>}
          {presetsState === 'ok' && <span className="muted sm pc-preset-why">
            {isSupplier && !presets.length
              ? 'No cost stack set up for you yet — ask the Stickballman12 team, or just type the numbers below.'
              : !activePreset
                ? (isSupplier ? 'Tap your name to refill the stack below, or just type it.'
                  : 'Tap one to fill the whole stack below, or just type it.')
                : presetEdited
                  ? `${activePreset.name}’s stack, edited below — the numbers on screen are the ones being used.`
                  : `${activePreset.name}: tip ${money(activePreset.tipAmt)} · shipping ${money(activePreset.shippingAmt)} · tax ${ratePct(activePreset.taxPct)} · gift card ${ratePct(activePreset.giftPct)}${activePreset.note ? ` · ${activePreset.note}` : ''}`}
          </span>}
        </div>
        <div data-guide="pc-cost">
        <div className="pc-grid">
          <NumField label="Shelf price" prefix="$" value={shelfPrice} onChange={setShelfPrice} placeholder="0.00" />
          <NumField label="Tax" suffix="%" value={rates.taxPct ?? ''} onChange={(v) => setRate('taxPct', v)} />
        </div>
        <div className="pc-grid three">
          <NumField label="Store discount" suffix="%" value={rates.storePct ?? ''} onChange={(v) => setRate('storePct', v)} />
          <NumField label="Promo / birthday" suffix="%" value={rates.promoPct ?? ''} onChange={(v) => setRate('promoPct', v)} />
          <NumField label="Gift card" suffix="%" value={rates.giftPct ?? ''} onChange={(v) => setRate('giftPct', v)} />
        </div>
        <div className="pc-grid">
          <NumField label="Coupon" prefix="$" value={couponAmt} onChange={setCouponAmt} placeholder="0.00" />
          <NumField label="Cashback" suffix="%" value={rates.cashbackPct ?? ''} onChange={(v) => setRate('cashbackPct', v)} />
        </div>
        <div className="pc-grid">
          <NumField label="Tip" prefix="$" value={tipAmt} onChange={setTipAmt} placeholder="0.00" />
          <NumField label="Shipping" prefix="$" value={shippingAmt} onChange={setShippingAmt} placeholder="0.00" />
        </div>
        </div>
        <p className="pc-note muted sm">
          The three percentages compound — each comes off what’s left, not off the shelf price — then the coupon, then tax.
          Rates stick on this device; the shelf price, coupon, tip and shipping clear with every pair.
          A supplier preset fills all of it at once and is shared with the whole team.
        </p>

        <div className="pc-stats" data-guide="pc-final">
          <div className="pc-stat">
            <span className="pc-stat-label">Final cost</span>
            <span className="pc-stat-val">{money(breakdown.finalCost)}</span>
          </div>
          <div className="pc-stat">
            <span className="pc-stat-label">Saved off sticker</span>
            <span className="pc-stat-val up">{money(breakdown.totalSaved)}</span>
          </div>
        </div>

        <details className="pc-details">
          <summary>Breakdown</summary>
          <table className="pc-break">
            <tbody>
              <BreakRow label="Shelf" value={breakdown.shelf} />
              <BreakRow label={`Store discount (${ratePct(rates.storePct)})`} value={breakdown.storeSaved} sign="−" />
              <BreakRow label={`Promo (${ratePct(rates.promoPct)})`} value={breakdown.promoSaved} sign="−" />
              <BreakRow label={`Gift card (${ratePct(rates.giftPct)})`} value={breakdown.giftSaved} sign="−" />
              {breakdown.couponSaved > 0 && <BreakRow label="Coupon" value={breakdown.couponSaved} sign="−" />}
              {breakdown.cashback > 0 && <BreakRow label={`Cashback (${ratePct(rates.cashbackPct)})`} value={breakdown.cashback} sign="−" />}
              <BreakRow label={`Tax (${ratePct(rates.taxPct)})`} value={breakdown.tax} sign="+" />
              {breakdown.tip > 0 && <BreakRow label="Tip" value={breakdown.tip} sign="+" />}
              {breakdown.shipping > 0 && <BreakRow label="Shipping" value={breakdown.shipping} sign="+" />}
              <BreakRow label="Final cost" value={breakdown.finalCost} bold />
            </tbody>
          </table>
        </details>

        {/* 4 — the call. Straight under the cost (owner, 2026-12-09): size → cost → the
            decision → the quick view. The verdict leads; what feeds it follows. */}
        <h3 className="pc-h">The call</h3>
        {verdict ? (
          <div className={`pc-verdict ${verdict.call}${markupMovedCall ? ' markup-moved' : ''}`}>
            <div className="pc-verdict-top">
              <span className="pc-verdict-call">{CALL_LABEL[verdict.call]}</span>
              <span className="muted sm">best on {verdict.best.label}</span>
            </div>
            <div className="pc-verdict-rows">
              <div><span className="muted sm">Payout</span><span>{money(verdict.best.payout)}</span></div>
              <div><span className="muted sm">Profit / pair</span><span className={verdict.best.profit >= 0 ? 'up' : 'down'}>{money(verdict.best.profit)}</span></div>
              <div><span className="muted sm">ROI</span><span className={verdict.best.profit >= 0 ? 'up' : 'down'}>{pct(verdict.best.roi)}</span></div>
              <div><span className="muted sm">Risk</span><span className={`pc-risk ${verdict.risk}`}>{RISK_LABEL[verdict.risk]}</span></div>
              {verdict.spread != null && (
                <div><span className="muted sm">Platform spread</span><span>{money(verdict.spread)}</span></div>
              )}
              {/* How fast this size sells on the market, and where that puts it among the
                  shoe's other sizes (Alex, 2026-12-10). */}
              {size && salesKnown && (
                <div data-size-speed="">
                  <span className="muted sm">Sells · size {size}</span>
                  <span>
                    {sales30Text(mktSales)} in 30 days
                    {speedRank && speedRank.of > 1 ? (
                      <span className="pc-verdict-sub">
                        {speedRank.rank === 1 && speedRank.n > 0 ? `Fastest of ${speedRank.of} sizes` : `#${speedRank.rank} fastest of ${speedRank.of} sizes`}
                      </span>
                    ) : null}
                  </span>
                </div>
              )}
              {/* What we already have of this size: Shopify's count, and supplier orders on the way. */}
              {size && own && (
                <div data-own-stock="">
                  <span className="muted sm">We have · size {size}</span>
                  <span>
                    {own.shop ? `${own.shop.qty} on Shopify` : 'Shopify not read'}
                    <span className="pc-verdict-sub">
                      {own.inc ? `${own.inc.transit} in transit${own.inc.ordered ? ` · ${own.inc.ordered} bought` : ''}${own.inc.approved ? ` · ${own.inc.approved} approved` : ''}` : 'orders not read'}
                    </span>
                  </span>
                </div>
              )}
              {/* The suggestion: how many pairs of this size to buy. Only a Buy gets a number. */}
              {suggested && suggested.state !== 'off' && (
                <div data-suggested-buy="">
                  <span className="muted sm">Suggested buy{size ? ` · size ${size}` : ''}</span>
                  <span className={suggested.qty > 0 ? 'pc-buy-qty' : ''}>
                    {suggested.state === 'ok' ? `${suggested.qty} pair${suggested.qty === 1 ? '' : 's'}`
                      : suggested.state === 'unknown' ? '—'
                        : 'None'}
                    <span className="pc-verdict-sub">
                      {suggested.state === 'ok' ? `${suggested.capped ? `the most for one size (${criteria.maxPairsSize})` : `${criteria.buySharePct}% of ${sales30Text(mktSales)} sold`}${suggested.held > 0 ? `, less ${suggested.held} we have` : ''} · ${money(suggested.qty * breakdown.finalCost)} to buy`
                        : suggested.state === 'covered' ? `we already have ${suggested.held} (Shopify + in transit + bought) — ${suggested.target} is the most to hold`
                        : suggested.state === 'unknown' ? (!size ? 'pick a size' : suggested.why === 'stock' ? (runStock == null ? 'reading our stock…' : 'our stock could not be read') : pricing ? 'reading the sales…' : 'sales not read')
                          : suggested.state === 'nosales' ? 'no market sales in 30 days'
                            : `it is a ${CALL_LABEL[verdict.call]}, not a Buy`}
                    </span>
                  </span>
                </div>
              )}
            </div>
            <p className="pc-verdict-note">{verdict.note}</p>
            {/* Which purchasing criterion it met, missed, or couldn't be checked against. */}
            <ul className="pc-checks" data-criteria-checks="">
              {verdict.checks.map((c) => (
                <li key={c.key} className={c.pass === true ? 'ok' : c.pass === false ? 'no' : 'unknown'}>
                  <span className="pc-check-mark" aria-hidden="true">{c.pass === true ? '✓' : c.pass === false ? '✕' : '?'}</span>
                  <span>{c.label}: <b>{c.key === 'sales' && c.pass === null ? (!size ? 'not checked — pick a size' : pricing ? 'reading…' : 'not read') : c.have}</b> <span className="muted">(needs {c.need})</span></span>
                </li>
              ))}
            </ul>
            {/* The one thing on this screen worth interrupting someone over: the call
                they're reading is their markup's, not the market's. Loud, specific, and
                it names what the answer would be without it — a warning that doesn't say
                what changed just makes people distrust the whole panel. */}
            {markupMovedCall && (
              <div className="pc-markup-alert" role="status">
                <span className="pc-markup-alert-flag">Markup changed this call</span>
                <p>
                  This is a <b>{CALL_LABEL[verdict.call]}</b> because of the markup you set.
                  At the market price it’s a <b>{CALL_LABEL[marketVerdict.call]}</b> —
                  {' '}{money(marketVerdict.best.profit)} a pair at {pct(marketVerdict.best.roi)} ROI,
                  against {money(verdict.best.profit)} at {pct(verdict.best.roi)} if it sells at your price.
                  A markup is a price you hope to get, not one anyone has offered yet.
                </p>
              </div>
            )}
            {anyMarkup && !markupMovedCall && (
              <p className="pc-verdict-note muted sm">
                Judged with your markup — the call is the same at the market price.
              </p>
            )}
          </div>
        ) : (
          <p className="muted mt" data-testid="pc-no-call">Enter a shelf price above and tap a size (or type a sale price below) to get a call.</p>
        )}
        <p className="pc-note muted sm" data-criteria="">
          <b>Purchasing criteria:</b> {criteriaSentence(criteria)}. “Buy” (the green light) needs all of them{criteria.minSalesMonth > 0 ? '; making the money without the market sales — or before they are read — is a “Watch”' : ''}.
          {!criteriaReady ? ' (Loading the saved criteria…)' : ''}
          {criteriaInfo && !criteriaInfo.saved ? ' These are the starting values.' : ''}
          {criteriaInfo?.saved && criteriaInfo.by ? ` Set by ${criteriaInfo.by}.` : ''}
          {/* Admin permission, not only the admin role: an account holding the admin-level
              "Manage user access" privilege may set the rule too (the server checks again). */}
          {hasPriv(user, 'manage_access') && <> <button type="button" className="btn ghost sm pc-criteria-edit" onClick={() => setEditCriteria(true)}>Change criteria</button></>}
        </p>
        <p className="pc-note muted sm" data-buy-rule=""><b>How many pairs:</b> {buyRuleSentence(criteria)}</p>
        {editCriteria && (
          <FormModal title="Purchasing criteria" submitLabel="Save"
            message="What a pair must meet to get a green light (Buy) — here, on buying requests, and for the advisor. Market sales are that size’s sales on GOAT/Alias in the last 30 days. 0 switches a criterion off. The last two set how many pairs are suggested for a size that is a Buy."
            fields={[
              { name: 'minSalesMonth', label: 'Minimum market sales a month', type: 'number', value: String(criteria.minSalesMonth), min: CRITERIA_LIMITS.minSalesMonth[0], max: CRITERIA_LIMITS.minSalesMonth[1], required: true },
              { name: 'minRoi', label: 'Minimum ROI (%)', type: 'number', step: '0.1', value: String(criteria.minRoi), min: CRITERIA_LIMITS.minRoi[0], max: CRITERIA_LIMITS.minRoi[1], required: true },
              { name: 'minProfit', label: 'Minimum profit a pair ($)', type: 'number', step: '0.01', value: String(criteria.minProfit), min: CRITERIA_LIMITS.minProfit[0], max: CRITERIA_LIMITS.minProfit[1], required: true, hint: '0 = judge on ROI and sales only.' },
              { name: 'buySharePct', label: 'Pairs to suggest: share of a size’s market sales in 30 days (%)', type: 'number', step: '0.1', value: String(criteria.buySharePct), min: CRITERIA_LIMITS.buySharePct[0], max: CRITERIA_LIMITS.buySharePct[1], required: true, hint: '10 = a size that sells 40 a month gets “buy 4”. 0 = suggest no number.' },
              { name: 'maxPairsSize', label: 'Most pairs to hold of one size', type: 'number', value: String(criteria.maxPairsSize), min: CRITERIA_LIMITS.maxPairsSize[0], max: CRITERIA_LIMITS.maxPairsSize[1], required: true, hint: 'Pairs we already have (Shopify, in transit, bought) come off it. 0 = no limit.' },
            ]}
            onSubmit={async (v) => {
              const r = await api.payoutCriteriaSave({ minSalesMonth: Number(v.minSalesMonth), minRoi: Number(v.minRoi), minProfit: Number(v.minProfit), buySharePct: Number(v.buySharePct), maxPairsSize: Number(v.maxPairsSize) });
              setCriteriaNow(r.criteria, { saved: true, by: user?.name || user?.username || 'you', when: new Date().toISOString() });
              setEditCriteria(false);
            }}
            onClose={() => setEditCriteria(false)} />
        )}

        <div className="pc-liq mt">
          <span className="pc-field-label">How often does it sell?</span>
          <div className="seg">
            {LIQUIDITY.map((l) => (
              <button type="button" key={l.key} className={`seg-btn ${liquidity === l.key ? 'on' : ''}`}
                aria-pressed={liquidity === l.key}
                onClick={() => { setLiquidityTouched(true); setLiquidity(liquidity === l.key ? '' : l.key); }}>{l.label}</button>
            ))}
          </div>
          {/* Say WHERE the answer came from. A picker that fills itself and doesn't
              explain why is a number nobody trusts — and this one drives the risk band. */}
          {velocity && velocity.sold > 0 ? (
            <span className="pc-liq-why muted sm">
              <strong>{velocity.sold}</strong> sold in {velocity.days} days · {velocity.per_week}/week
              {Object.keys(velocity.channels || {}).length
                ? ` · ${Object.entries(velocity.channels).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ')}`
                : ''}
              {liquidityTouched ? ' — you overrode this' : ''}
            </span>
          ) : velocity ? (
            <span className="pc-liq-why muted sm">no sales in the last {velocity.days} days — pick one</span>
          ) : null}
        </div>

        {/* How often this SIZE sells on the market (GOAT/Alias) — the number the purchasing
            criteria judge. Ours above is how fast WE sell the style; this is everybody. */}
        {size && mktSales !== undefined && (
          <div className="pc-mkt" data-market-sales="">
            <span className="pc-mkt-h">Market sales · size {size} <span className="muted">(GOAT / Alias)</span></span>
            {mktSales ? (
              <>
                <div className="pc-mkt-rows">
                  <div><span className="muted sm">Last 30 days</span><span><b>{mktSales.sold_30d}{mktSales.capped ? '+' : ''}</b> sold</span></div>
                  <div><span className="muted sm">Last 7 days</span><span>{mktSales.sold_7d} sold</span></div>
                  <div><span className="muted sm">Average a week</span><span>{mktSales.per_week}</span></div>
                  <div><span className="muted sm">Average a month</span><span>{mktSales.per_month}</span></div>
                  {mktSales.avg_30d != null && <div><span className="muted sm">Sold for (30 days)</span><span>{money(mktSales.avg_30d)} avg · {money(mktSales.low_30d)}–{money(mktSales.high_30d)}</span></div>}
                </div>
                <p className="muted sm pc-mkt-foot">
                  Averages over the last {mktSales.avg_days} days.
                  {mktSales.capped ? ' Selling faster than the 200 sales Alias returns at once, so these are floors.' : ''}
                  {!mktSales.sold_30d && mktSales.last?.[0] ? ` Last sold ${estDate(mktSales.last[0].at)} EST for ${money(mktSales.last[0].price)}.` : ''}
                  {!mktSales.sold_30d && !mktSales.last?.length ? ' No sales on record for this size.' : ''}
                </p>
              </>
            ) : (
              <p className="muted sm pc-mkt-foot">Couldn’t be read from Alias just now.{criteria.minSalesMonth > 0 ? ' Until it is, this pair can’t get a green light.' : ''}{' '}
                <button type="button" className="btn ghost sm" disabled={pricing} onClick={() => tapSize(size, basis, { salesOnly: true })}>{pricing ? 'Reading…' : 'Try again'}</button></p>
            )}
          </div>
        )}

        {/* 1½ — Quick view, every size (Alex, 2026-12-08): the whole run priced as soon as
            the shoe is looked up — ask and payout on both platforms, the best one, profit a
            pair, and each row tinted by its own buy call. The cost is the one above (the
            shelf price doesn't change with the size); tap a row for that size's full call. */}
        <PlatformBySize
          quick auto title="Quick view — all sizes"
          criteria={criteria} criteriaReady={criteriaReady}
          onSales={setRunSales}
          onStock={setRunStock}
          sku={product?.sku || ''}
          sizes={sizeRows}
          basis={basis}
          finalCost={breakdown.finalCost}
          fees={fees}
          currentSize={size}
          onSignOut={onSignOut}
          onPickSize={(sz) => { if (String(sz) !== String(size)) tapSize(sz); }}
        />

        {market && market._empty && (
          <p className="muted mt">Alias has no live prices for size {size} — type the sale price below.</p>
        )}

        {hasMarket && (
          <MarketStrip
            title={`Size ${market.size} · live Alias market · ${basis === 'with_you' ? 'With You' : 'Consigned'} — lowest ask is filled in below; tap another to use it instead`}
            cols={MARKET_COLS} row={market} activeValue={sale.alias}
            onUse={(v) => setSale((s) => ({ ...s, alias: v }))} />
        )}

        {sxRow && (
          <MarketStrip
            title={`Size ${size} · live StockX market — lowest ask is filled in below; tap another to use it instead`}
            cols={SX_MARKET_COLS} row={sxRow} activeValue={sale.stockx}
            onUse={(v) => setSale((s) => ({ ...s, stockx: v }))}
            // A near-miss on the catalogue is usually the right shoe in the wrong
            // colourway. Better to say so than to price the wrong pair silently.
            note={sxRow.inexact
              ? `StockX matched “${sxRow.title || 'a different listing'}” rather than this exact style — check before trusting it.`
              : null} />
        )}
        {sx?.error && <div className="notice mt">{sx.error}</div>}
        {sx && sx.configured && !sxRow && !sx.error && (
          <p className="muted mt">StockX has no market for size {size}.</p>
        )}

        {/* 3 — what each platform pays */}
        <div className="pc-h-row">
          <h3 className="pc-h">Expected payouts</h3>
          <div className="pc-markup-switch">
            <span className="muted sm">Markup</span>
            <div className="seg sm">
              <button type="button" className={`seg-btn ${markupOn ? '' : 'on'}`} aria-pressed={!markupOn}
                onClick={() => setMarkupOn(false)}>Off</button>
              <button type="button" className={`seg-btn ${markupOn ? 'on' : ''}`} aria-pressed={markupOn}
                onClick={() => setMarkupOn(true)}>On</button>
            </div>
          </div>
        </div>
        {markupOn && (
          <p className="muted sm pc-markup-help">
            List above the ask. The call above is made on the marked-up prices while this is on.
          </p>
        )}
        <div className="pc-payouts">
          {payouts.map((p) => (
            <div className="pc-payout" key={p.platform}>
              <div className="pc-payout-head">{p.label}</div>
              <div className={`pc-grid ${markupOn ? 'three' : ''}`.trim()}>
                <NumField label="Sale price" prefix="$" value={sale[p.platform]}
                  onChange={(v) => setSale((s) => ({ ...s, [p.platform]: v }))} placeholder="0.00" />
                {/* Only while the switch is on — a markup box sitting there with a number
                    in it that isn't being applied is worse than no box at all. */}
                {markupOn && (
                  <NumField label="Markup" suffix="%" value={markup[p.platform]}
                    onChange={(v) => setMarkup((m) => ({ ...m, [p.platform]: v }))}
                    placeholder="0" hint="above the ask" />
                )}
                <NumField label="Fee" suffix="%" value={feeOverride[p.platform]}
                  onChange={(v) => setFeeOverride((f) => ({ ...f, [p.platform]: v }))}
                  placeholder={String(DEFAULT_FEE_PCT[p.platform])}
                  hint={`default ${pct(DEFAULT_FEE_PCT[p.platform])}`} />
              </div>
              {p.salePrice > 0 ? (
                <table className="pc-break">
                  <tbody>
                    <BreakRow label="Sale" value={p.salePrice} />
                    {p.markupAmount > 0 && (
                      <>
                        <BreakRow label={`Markup (${ratePct(p.markupPct)})`} value={p.markupAmount} sign="+" />
                        {/* The number the pair is actually sold at — the fee below is a
                            cut of THIS, not of the ask it started from. */}
                        <BreakRow label="Listed at" value={p.listedPrice} />
                      </>
                    )}
                    <BreakRow label={`Fees (${pct(p.feePct)})`} value={p.feeAmount} sign="−" />
                    <tr className="pc-break-total"><td>Payout</td><td className="pc-break-val">{money(p.payout)}</td></tr>
                    <tr className={p.profit >= 0 ? 'pc-profit up' : 'pc-profit down'}>
                      <td>Profit</td><td className="pc-break-val">{money(p.profit)}</td>
                    </tr>
                    <tr className={p.profit >= 0 ? 'pc-profit up' : 'pc-profit down'}>
                      <td>ROI</td><td className="pc-break-val">{breakdown.finalCost > 0 ? pct(p.roi) : '—'}</td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <p className="muted sm pc-payout-empty">
                  {p.platform === 'alias' || sx?.configured
                    ? 'Enter a sale price, or tap a size above.'
                    : 'Enter a sale price — StockX prices aren’t configured on this server.'}
                </p>
              )}
            </div>
          ))}
        </div>

        {/* 5 — the same question, asked about a whole list. It lives DOWN HERE, under the
            cost stack, on purpose: every pasted price is run through the register above,
            so a supplier preset tapped once at the top prices forty rows. Behind a mode
            toggle it would have meant re-entering a stack that was already on screen. */}
        <div className="pc-batch-sep">
          <h3 className="pc-h">Or price a whole list</h3>
          <p className="muted sm pc-batch-intro">
            A supplier sent you forty pairs? Paste the message. Every row is priced against
            the same market and the same cost stack you just filled in above.
          </p>
          <BatchAnalysis
            criteria={criteria}
            criteriaReady={criteriaReady}
            stack={{
              storePct: rates.storePct, promoPct: rates.promoPct, giftPct: rates.giftPct,
              cashbackPct: rates.cashbackPct, taxPct: rates.taxPct,
              tipAmt, shippingAmt,
            }}
            feeOverride={feeOverride}
            basis={basis}
            onSignOut={onSignOut}
            onStage={setListStage}
          />
        </div>

      </div>

      {manageOpen && (
        <PresetManager
          presets={presets}
          onClose={() => setManageOpen(false)}
          onSignOut={onSignOut}
          onSaved={(saved) => {
            setPresets((list) => {
              const next = list.some((x) => x.id === saved.id)
                ? list.map((x) => (x.id === saved.id ? saved : x))
                : [...list, saved];
              return next.sort((a, b) => a.name.localeCompare(b.name));
            });
            // Editing the supplier currently applied has to move the numbers on screen
            // too — otherwise the chip names a stack the calculator isn't using.
            if (saved.id === presetId) applyPreset(saved, { toggle: false });
          }}
          onDeleted={(id) => {
            setPresets((list) => list.filter((x) => x.id !== id));
            if (id === presetId) setPresetId(null);
          }}
        />
      )}
      {/* The "?" guide (docs/context/page-guide.md). A supplier gets a help object of their own:
          it holds no staff button, no staff page and no privilege name. A dialog closes it. */}
      <PageGuide name="Payout Calculator" help={isSupplier ? PAYOUT_SUPPLIER_HELP : PAYOUT_HELP} tour={isSupplier ? payoutSupplierTour : payoutTour} fallback="start"
        closeSignal={guideShut + (manageOpen ? 100000 : 0) + (editCriteria ? 200000 : 0)}
        helpKey={payoutHelpKey({ supplier: isSupplier, camera: showCam, looking, pricing, error: !!error, presets: presetsState, presetCount: presets.length,
          noAlias: notConfigured, product: !!product, sizes: sizes.length, size: !!size, call: verdict?.call || '', markupMoved: markupMovedCall,
          criteriaReady, salesUnread: !!size && mktSales === null, hasPrice: payouts.some((p) => p.salePrice > 0), hasCost: breakdown.finalCost > 0, list: listStage })}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); setError('The guide was open, so that scan was not taken. Scan it again.'); } }} />
    </div>
  );
}
