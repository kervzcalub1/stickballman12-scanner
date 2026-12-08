// The receipt parser, run on OUR server (docs/context/receipts.md → "Check mailboxes").
//
// parser.make.js is a byte-for-byte copy of ~/Make.com Stickballman12/receipt-parser/parser.js —
// the same file the Make order-number lookup (scenario 6282792) runs in its "Run code" module.
// It is not an ES module: it is a function BODY that reads `input` and ends in a top-level
// `return`, which is how Make runs it. So it is loaded as text and wrapped here, exactly the
// way its own tests (test-sweep.js) run it.
//
// Why here and not in Make: Make bills its code step by running time, and the sweep ran it
// once per email in 11 folders — ~710 credits a run. Make now only fetches mail and POSTs it
// raw (api/receipts/ingest-raw.js); the parsing costs nothing.
//
// To update: `npm run receipts:sync-parser` copies the Make copy over this one.
import fs from 'node:fs';
import { parserFetch } from './lookups.js';

let fn = null;
function load() {
  if (fn) return fn;
  const src = fs.readFileSync(new URL('./parser.make.js', import.meta.url), 'utf8');
  // `fetch` is a parameter so a caller can switch the lookups off without touching the parser's
  // text: inside the wrapper the name resolves to the argument, not the global.
  // eslint-disable-next-line no-new-func
  fn = new Function('input', 'fetch', `return (async () => {\n${src}\n})();`);
  return fn;
}

const noLookups = async () => { throw new Error('lookups off'); };

/**
 * One email in → `{ post, skip?, parsed? }`. `parsed` is the /api/receipts/ingest body
 * (message_key, store, store_location, order_number, totals, items, recipients, text …).
 * `post:false` = not a receipt (marketing, shipping notices).
 *
 * `lookups: false` parses without the style-code lookups (the Make name helper, the StockX UPC
 * proxy, our own sku-lookup): every one fails at once, which the parser already survives with a
 * warning. For the mailbox trial, which reads mail Make has also read — a second round of
 * lookups would cost credits to learn nothing. The items then keep what the receipt itself
 * printed (no resolved style code; a Nike size as printed).
 */
export async function parseReceiptEmail(email, { lookups = true } = {}) {
  // Its lookups (a name's style code, a UPC, Yahoo) are answered by our own server: lookups.js.
  return load()({ mode: 'sweep', ...email }, lookups ? parserFetch : noLookups);
}

/**
 * The parser's other mode: an order / transaction number plus the emails that carry it
 * (`y_list`: [{ folder, subject, from, date, text, html }]) → `{ ok, status, body }`, where
 * `body` is the JSON the Make lookup scenario (6282792) answered with. Used when our own server
 * searched the mailboxes (api/_lib/mailboxes.js). `y_list` must not be empty: with none the
 * parser would go and ask Make's Yahoo helper.
 */
export async function parseReceiptLookup({ tid, y_list }) {
  if (!Array.isArray(y_list) || !y_list.length) return { ok: false, status: 404, body: JSON.stringify({ ok: false, error: 'not_found' }) };
  return load()({ tid, y_list }, parserFetch);
}
