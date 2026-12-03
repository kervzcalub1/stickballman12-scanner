// POST /api/cart/receipt-upcs  { cartId, rows:[{ upc, name, size, qty, unitPrice, totalPrice, sku, source }] }
//   -> { ok, rows, looked }
//
// A receipt PASTED in the paste format (src/lib/receiptParse.js) can carry a UPC and no
// style code — Dick's Sporting Goods prints a name, a barcode number and a price. A row
// keyed on a UPC matches nothing downstream, so each one is turned into the style code and
// the size it names, with exactly the checks a photo read's UPCs get (`resolveReceiptUpcs`):
// the GS1 check digit, the receiving lookup (StockX → Nike → our stock → Alias), the size
// against a printed one, the name against the catalogue's. A row that fails keeps its
// price, stays without a style code, and carries a `note` saying why.
//
// Nothing is saved here. The rows go back to the same review table, unticked.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from '../_lib/util.js';
import { getBuyCart, dbConfigured } from '../_lib/db.js';
import { cartVisibleTo, requireBuyerAccess } from '../_lib/buycart.js';
import { resolveReceiptUpcs } from '../_lib/receipt-ai.js';
import { gtinValid } from '../../src/lib/gtin.js';
import { readUpcField } from '../../src/lib/receiptParse.js';

const MAX_ROWS = 300;
// Distinct UPCs looked up in one call. Each is up to four catalogue requests.
const MAX_UPCS = 120;
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Absent stays absent: `Number(null)`, `Number('')`, `Number('  ')` and `Number([])` are all 0, and a
// missing price is not a price of $0.00. Only a number, or a string that is one, is an amount.
const num = (v) => {
  const t = typeof v === 'string' ? v.trim() : v;
  if (!(typeof t === 'number' || (typeof t === 'string' && t !== ''))) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n < 1e7 ? Math.round(n * 100) / 100 : null;
};

/**
 * The lookup can name the shoe and not its size (an Alias match by style only). On a receipt
 * that printed no size either, the row is not finished: it says so instead of looking done.
 */
export const sized = (r) => {
  if (!(r.sku && !r.size)) return r;
  const ask = `UPC ${r.upc} gave the style code but not the size. Type the size off the box.`;
  // Said even beside another note (a name that disagrees): both are things to act on.
  return { ...r, note: r.note ? `${r.note} ${ask}` : ask };
};

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['supplier', 'warehouse', 'ph_team']);
  if (!user) return;
  if (!(await requireBuyerAccess(req, res, user))) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 12 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded — wait a minute before reading another.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const cartId = Number(body.cartId);
  if (!Number.isInteger(cartId)) return send(res, 400, { ok: false, error: 'Which request?' });
  if (!Array.isArray(body.rows) || !body.rows.length) return send(res, 400, { ok: false, error: 'No lines to look up.' });
  if (body.rows.length > MAX_ROWS) return send(res, 400, { ok: false, error: `Too many lines (${MAX_ROWS} at most).` });

  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return send(res, 404, { ok: false, error: 'That buying request does not exist.' });
    if (!cartVisibleTo(user, cart)) return send(res, 403, { ok: false, error: 'You do not have access to this request.' });
    if (user.role === 'supplier' && !isPrivileged(user.role) && Number(cart.buyer_user_id) !== Number(user.uid))
      return send(res, 403, { ok: false, error: 'You do not have access to this request.' });

    // Only what a row is made of is taken from the request; nothing else rides along.
    const rows = body.rows.map((r) => {
      const qty = Number.isInteger(Number(r?.qty)) && Number(r.qty) > 0 ? Math.min(Number(r.qty), 999) : 1;
      // The same reading of a UPC the paste parser does: incomplete (a `?`, a letter) or the wrong
      // length is never looked up, and never cut down to a number that happens to be valid.
      // The WHOLE field is read, however long (the body is capped at 256 KB): cutting it first
      // could cut off the very character that makes it incomplete.
      const code = r?.upc == null || r.upc === '' ? {} : readUpcField(String(r.upc));
      const sku = str(r?.sku, 40).toUpperCase();
      const note = str(r?.note, 240);
      return {
        sku, size: str(r?.size, 12) || null, qty, name: str(r?.name, 120) || null,
        unitPrice: num(r?.unitPrice), totalPrice: num(r?.totalPrice),
        source: ['pdf', 'ocr', 'paste', 'manual', 'email'].includes(r?.source) ? r.source : 'paste',
        ...(code.upc ? { upc: code.upc } : {}),
        ...(code.bad && !sku ? { note: code.bad } : note ? { note } : {}),
      };
    });
    // A row that already has its style code keeps it: the UPC is looked up only where it is
    // the one thing naming the shoe.
    const need = rows.filter((r) => r.upc && !r.sku);
    const distinct = new Set(need.map((r) => r.upc));
    if (distinct.size > MAX_UPCS)
      return send(res, 400, { ok: false, error: `Too many different UPCs to look up at once (${MAX_UPCS} at most).` });
    // A UPC that fails its check digit was typed or read wrong. The photo reader may repair one
    // from its second reading; here there is no second reading, and with no size printed the
    // "one other line that fits" would be a guess at the SIZE. So it is never repaired: it is said.
    const bad = (r) => ({ ...r, sku: '', note: `UPC ${r.upc} fails its check digit — a digit is wrong or missing. Check it against the receipt, or type the style code.` });
    const done = await resolveReceiptUpcs(need.filter((r) => gtinValid(r.upc)));
    let i = 0;
    const out = rows.map((r) => (!(r.upc && !r.sku) ? r : gtinValid(r.upc) ? sized(done[i++]) : bad(r)));
    return send(res, 200, { ok: true, rows: out, looked: distinct.size });
  } catch (e) {
    console.error('[cart/receipt-upcs]', e.message);
    return send(res, 500, { ok: false, error: 'Could not look the UPCs up. The lines are still here: type the style codes, or try again.' });
  }
}
