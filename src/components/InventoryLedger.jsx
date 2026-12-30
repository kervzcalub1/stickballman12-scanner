// Inventory's On hand / Committed / Available (docs/context/inventory.md, order-ledger.md).
// Shown only where the order ledger is on. `shoe` = one entry of POST /api/items/stock:
// { sizes: [{ size, on_hand, committed, available, oversold }], on_hand, committed, available,
//   oversold, holds: [a unit + its order], held: [{ why, n }] }.
// An order reserves a pair of a shoe and size, never one sticker: nothing here marks a single pair.
import React from 'react';
import { PLATFORM_LABEL, EXCEPTION_WORDS, orderNo, sizeNumbers, oversoldWords, heldWords } from '../lib/orderLedger.js';
import { PH_DATETIME } from '../lib/format.js';

const pairs = (n) => `${n} pair${n === 1 ? '' : 's'}`;
const ALL_PAIRS = 'These numbers are for the whole shoe. They can be larger than the pairs listed on the line.';

// Unavailable · Committed · Available · On hand for a whole shoe (four columns, as Shopify lays
// them out), the oversold sizes in red, and the
// pairs we still have that are not counted. Committed opens the orders when it is above 0.
export function LedgerNumbers({ shoe, onCommitted }) {
  if (!shoe) return null;
  const over = shoe.sizes.filter((z) => z.oversold > 0);
  const held = heldWords(shoe.held);
  const heldN = (shoe.held || []).reduce((t, h) => t + h.n, 0);
  return (
    <div className="inv-led" data-testid="inv-led" title={ALL_PAIRS} onClick={(e) => e.stopPropagation()}>
      <div className={`inv-led-nums${over.length ? ' is-oversold' : ''}`}>
        <div className={`inv-led-stat${heldN ? '' : ' zero'}`} title={held || 'Every pair we hold of this shoe is counted as On hand.'}>
          <span className="inv-led-label">Unavailable</span>{' '}<b data-led="unavailable">{heldN}</b>
        </div>
        {shoe.committed > 0 ? (
          <button type="button" className="inv-led-stat inv-led-com on" data-testid="inv-led-committed" title="Show the orders that hold these pairs"
            onClick={(e) => { e.stopPropagation(); onCommitted(null); }}>
            <span className="inv-led-label">Committed</span>{' '}<b data-led="committed">{shoe.committed}</b>
          </button>
        ) : (
          <div className="inv-led-stat zero">
            <span className="inv-led-label">Committed</span>{' '}<b data-led="committed">0</b>
          </div>
        )}
        <div className={`inv-led-stat inv-led-stat--available${shoe.available === 0 ? ' zero' : ''}`}>
          <span className="inv-led-label">Available</span>{' '}<b data-led="available">{shoe.available}</b>
        </div>
        <div className={`inv-led-stat${shoe.on_hand === 0 ? ' zero' : ''}`}>
          <span className="inv-led-label">On hand</span>{' '}<b data-led="on_hand">{shoe.on_hand}</b>
        </div>
      </div>
      {over.slice(0, 3).map((z) => <div className="inv-led-over" data-testid="inv-led-oversold" key={z.size}>{oversoldWords(z.oversold, z.size)}</div>)}
      {over.length > 3 && <div className="inv-led-over">{over.length - 3} more size{over.length - 3 === 1 ? ' is' : 's are'} oversold. Open Committed to see every order.</div>}
      {held && <div className="inv-led-held muted" data-testid="inv-led-held">{held}</div>}
    </div>
  );
}

// The header of the four columns, for the desktop table (the phone card labels each number itself).
export function LedgerHead() {
  return (
    <div className="inv-led-nums inv-led-head" aria-hidden="true">
      <span title="Pairs we hold that are not counted as On hand, for example: no box, box swap, held by an issue, on the waitlist.">Unavailable</span>
      <span title="Pairs that orders are waiting for.">Committed</span>
      <span title="On hand less Committed: what can still be sold.">Available</span>
      <span title="Pairs in stock.">On hand</span>
    </div>
  );
}

// The sizes of an open line that holds stock, as a table with each size's numbers. The size itself is
// still the button that narrows the row to that size; Committed is its own button beside it.
export function LedgerSizes({ sizes, shoe, active = null, onPick, onCommitted }) {
  if (!sizes || !sizes.length) return <span className="muted">—</span>;
  return (
    <table className="szq-ledger szq-table" onClick={(e) => e.stopPropagation()}>
      <thead><tr><th>Size</th><th>Committed</th><th>Available</th><th>On hand</th></tr></thead>
      <tbody>
        {sizes.map((s) => {
          const z = sizeNumbers(shoe, s.size) || { on_hand: 0, committed: 0, available: 0, oversold: 0 };
          return (
            <tr className={`szq-led${z.committed > 0 ? ' committed' : ''}${z.oversold > 0 ? ' oversold' : ''}`} key={s.size} data-size={s.size}>
              <td>
                <button type="button" className={`szq-chip pick ${active === s.size ? 'on' : ''}`}
                  aria-pressed={active === s.size} title={active === s.size ? 'Show every size' : `Show only size ${s.size}`}
                  onClick={(e) => { e.stopPropagation(); onPick(s.size); }}>
                  <span className="szq-size">{s.size}</span><span className="szq-qty">×{s.qty}</span>
                </button>
              </td>
              <td className={z.committed > 0 ? '' : 'zero'}>
                {z.committed > 0 ? (
                  <button type="button" className="szq-led-com" title={`Show the orders that hold size ${s.size}`}
                    onClick={(e) => { e.stopPropagation(); onCommitted(z.size); }}>{z.committed}<span className="vh"> committed</span></button>
                ) : <span>0<span className="vh"> committed</span></span>}
              </td>
              <td className={`szq-led-avail${z.available === 0 ? ' zero' : ''}`}>
                {z.available}<span className="vh"> available</span>
                {z.oversold > 0 && <span className="szq-led-over" title={oversoldWords(z.oversold)}>Oversold by {z.oversold}</span>}
              </td>
              <td className={z.on_hand === 0 ? 'zero' : ''}>{z.on_hand}<span className="vh"> on hand</span></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// The orders that hold a shoe's committed pairs (all sizes, or one). One line per order and size.
export function CommittedOrders({ name, sku, shoe, size = null, onClose }) {
  const holds = (shoe?.holds || []).filter((h) => size == null || (h.size_key || '?') === size);
  const lines = [];
  for (const h of holds) {
    const key = `${h.platform}|${orderNo(h)}|${h.size_key}|${h.state}`;
    const at = lines.find((l) => l.key === key);
    if (at) at.n += 1; else lines.push({ key, n: 1, h });
  }
  const over = (shoe?.sizes || []).filter((z) => z.oversold > 0 && (size == null || z.size === size));
  const now = Date.now();
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" data-testid="inv-committed" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Committed pairs{size ? ` · size ${size}` : ''}</h3>
        <p className="muted sm" style={{ marginTop: '-4px' }}>{name || sku}{name && sku ? ` (${sku})` : ''}</p>
        {!lines.length ? <p className="muted">No order holds a pair of this shoe{size ? ` in size ${size}` : ''} any more.</p> : (
          <>
            <p className="sm">{lines.length === 1 ? 'This order holds' : 'These orders hold'} {pairs(holds.length)} of this shoe{size ? ` in size ${size}` : ''}. An order reserves a pair of the shoe and size, not one sticker, so no single pair is marked.</p>
            {over.map((z) => <p className="inv-led-over" key={z.size}>{oversoldWords(z.oversold, z.size)}</p>)}
            <ul className="inv-com-list">
              {lines.map(({ key, n, h }) => {
                const shippedNoScan = h.state === 'exception';
                const late = !shippedNoScan && h.ship_by && new Date(h.ship_by).getTime() < now;
                return (
                  <li key={key} data-testid="inv-committed-order">
                    <b>{PLATFORM_LABEL[h.platform] || h.platform || 'Unknown platform'} order {orderNo(h) || '(no number)'}</b> holds {pairs(n)} of size {h.size_key || '?'}.{' '}
                    {shippedNoScan ? <span className="inv-com-late">Shipped without a scan. {EXCEPTION_WORDS.shipped_no_scan}</span>
                      : !h.ship_by ? <span className="muted">No ship-by time is on record for it.</span>
                        : late ? <span className="inv-com-late">It had to ship by {PH_DATETIME.format(new Date(h.ship_by))} EST. This order is late.</span>
                          : <span>It has to ship by {PH_DATETIME.format(new Date(h.ship_by))} EST.</span>}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="modal-actions"><button className="btn primary" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
