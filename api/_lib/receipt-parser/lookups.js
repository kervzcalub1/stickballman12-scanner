// What the receipt parser looks up while it reads — answered by OUR server, not by Make.
//
// parser.make.js is a byte-for-byte copy of the parser Make ran, so its lookups are still
// written as web calls: a Make scenario for a shoe's style code by its receipt name, a Make
// scenario to search Yahoo, a StockX proxy for a UPC. It makes every one of them through the
// `fetch` it is handed (index.js), so that is where they are turned around: `parserFetch` answers
// those three addresses itself, in the shape the parser expects, and passes anything else on.
//
//   name → style code   Champs / Foot Locker print only an abbreviated name ("NIKE M CAITLIN
//                       1-YL/BL/PK"). Was Make scenario 6286830 (Gemini + Google Search + a data
//                       store). Now: `receipt_name_styles` (the memory) → an OpenAI model with
//                       web search, the same instructions, the same answer format. No AI key on
//                       the server, or the model call fails → the Make helper is asked as before,
//                       so nothing stops working. RECEIPT_NAME_AI=off sends every name to Make.
//   Yahoo search        our own mailbox connection (the parser only asks when it is handed no
//                       emails, which our lookups never do).
//   UPC → style + size  the scanner's lookup (`resolveUpc`: StockX → Nike's feed → our stock →
//                       Alias) instead of the one StockX call — a Nike Factory Store receipt of
//                       30 pairs came back without a single style code from that one source.
import { dbConfigured, getReceiptNameStyle, saveReceiptNameStyle } from '../db.js';

const NAME_HOOK = 'https://hook.us2.make.com/gp1redg9l3dwhq3o5f7ee8ga5m5m4wdk';
const YAHOO_HOOK = 'https://hook.us2.make.com/kkisfswitrr4y62kwlt9ek64xlebdpkc';
const UPC_PROXY = 'https://bypass-stock-x-host-railway-stock-x.up.railway.app/stockx-upc-search';

const OPENAI_URL = 'https://api.openai.com/v1/responses';
export const NAME_MODEL = () => process.env.RECEIPT_NAME_MODEL || 'gpt-5.4-mini';
const NAME_TIMEOUT_MS = 60_000;
export const nameLookupConfigured = () => !!process.env.OPENAI_API_KEY && String(process.env.RECEIPT_NAME_AI || '').toLowerCase() !== 'off';

// The instructions the Make scenario gave Gemini, word for word but for the search tool's name.
export const NAME_INSTRUCTIONS = `You identify the manufacturer STYLE CODE for a shoe from one abbreviated line on a Champs Sports / Foot Locker / Kids Foot Locker receipt. Use web search. Trust, in order: footlocker.com, champssports.com, kidsfootlocker.com, nike.com, jordan, adidas.com, newbalance.com, jdsports.com, stockx.com, goat.com. Foot Locker's receipt abbreviations: LO=Low, MID=Mid, HI=High, RTR=Retro, SE=Special Edition, PRM=Premium, NBCK=Nubuck, SDE=Suede, LTHR=Leather, BK=Black, WHT=White, GRY=Grey, RD=Red, BL=Blue, GRN=Green, NVY=Navy, UNI=University, SL=Sail, GS=Grade School, PS=Preschool, TD=Toddler, W=Women's. The colorway after the dash MUST match the style code's colorway suffix (e.g. BK/BK is Black/Black). If several colorways share a model number, pick the one whose colorway matches; if you cannot determine the colorway, say CONFIDENCE: low. Never invent a code. Answer ONLY in exactly this format, one field per line, no extra text:
STYLE: <style code like IB6651-001, or NONE>
NAME: <full product name>
COLORWAY: <colorway as the brand names it>
BRAND: <brand>
CONFIDENCE: <high|medium|low>
SOURCE: <one URL that shows the style code>
REASON: <one sentence>`;

/** The model's answer (the fixed format above) → the fields. Exported for the test. */
export function readNameAnswer(text) {
  const t = String(text || '');
  const pick = (k) => { const m = t.match(new RegExp(`^\\s*\\**${k}\\**\\s*:\\s*(.+)$`, 'mi')); return m ? m[1].replace(/[`*]/g, '').trim() : ''; };
  let style = pick('STYLE').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (style === 'NONE') style = '';
  // Nike / Jordan IB6651-001 · adidas IH8223 · New Balance M990GL6 · ASICS 1201A019-100
  const found = !!style && /^[A-Z0-9]{4,10}(-[A-Z0-9]{2,4})?$/.test(style) && /\d/.test(style);
  const conf = (pick('CONFIDENCE').toLowerCase().match(/high|medium|low/) || [''])[0] || null;
  return {
    found, cached: false, style_sku: found ? style : null, product_name: pick('NAME') || null, colorway: pick('COLORWAY') || null,
    brand: pick('BRAND') || null, confidence: found ? conf : null,
    source_url: (pick('SOURCE').match(/https?:\/\/[^\s)]+/) || [null])[0], reason: pick('REASON') || null,
  };
}

async function askModel(name, store) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), NAME_TIMEOUT_MS);
  try {
    const r = await fetch(process.env.RECEIPT_NAME_AI_URL || OPENAI_URL, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({
        model: NAME_MODEL(), instructions: NAME_INSTRUCTIONS, tools: [{ type: 'web_search' }],
        input: `Receipt line: ${name}\nStore: ${store || 'champs'}`,
      }),
    });
    if (!r.ok) throw new Error(`the name lookup answered ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    const out = await r.json();
    const text = (out.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n') || out.output_text || '';
    return readNameAnswer(text);
  } finally { clearTimeout(timer); }
}

export const IO = { askModel, fetch: (...a) => globalThis.fetch(...a) };
const inFlight = new Map();   // one name asked once, however many lines and receipts carry it at the same moment

/**
 * A receipt's shoe name → `{ ok, found, style_sku, product_name, colorway, brand, confidence,
 * source_url, reason, cached }` — the answer the Make helper gave. Remembered once found.
 */
export async function styleByName(name, store) {
  const shown = String(name || '').trim();
  const key = shown.toLowerCase();
  if (!key) return { ok: true, found: false, name: null, reason: 'no name' };
  if (dbConfigured()) {
    try {
      const had = await getReceiptNameStyle(key);
      if (had?.style_sku) return { ok: true, found: true, cached: true, name: shown, style_sku: had.style_sku, product_name: had.product_name, colorway: had.colorway, brand: had.brand, confidence: had.confidence, source_url: had.source_url, reason: had.reason };
    } catch (e) { console.warn('[receipt-lookups] name memory:', e.message); }
  }
  if (!inFlight.has(key)) {
    inFlight.set(key, (async () => {
      const a = await IO.askModel(shown, store);
      // Only a FOUND code is remembered (as the Make data store did): a miss is asked again next time.
      if (a.found && dbConfigured()) await saveReceiptNameStyle({ key, receiptName: shown, store: store || null, ...a }).catch((e) => console.warn('[receipt-lookups] remember:', e.message));
      return { ok: true, name: shown, ...a };
    })().finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

// A few UPCs at a time: the parser asks for every line of a receipt in the same instant.
let upcRunning = 0; const upcWaiting = [];
async function upcSlot(fn) {
  if (upcRunning >= 5) await new Promise((go) => upcWaiting.push(go));
  upcRunning += 1;
  try { return await fn(); } finally { upcRunning -= 1; upcWaiting.shift()?.(); }   // may run one over the limit for a moment: harmless
}
/** A UPC through the scanner's lookup, in the shape of the StockX proxy's answer. */
async function upcAnswer(upc) {
  const { resolveUpc } = await import('../../upc-search.js');
  const hit = await upcSlot(() => resolveUpc(String(upc || '').replace(/\D/g, '')));
  if (!hit?.sku) return { ok: true, result: { data: { variants: null } } };
  const fb = hit.fb || {};
  return { ok: true, via: hit.via, result: { data: { variants: [{
    id: null, traits: { size: hit.scannedSize || null },
    product: { id: null, styleId: hit.sku, title: fb.name || fb.title || null, brand: fb.brand || null, media: { imageUrl: fb.image || null } },
  }] } } };
}
/** The emails carrying a number in the connected Yahoo mailboxes, as the Make helper listed them. */
async function yahooAnswer(tid, folders) {
  const { searchMail } = await import('../mailboxes.js');
  const { emails } = await searchMail(tid, { perFolder: 5 });
  const want = new Set((Array.isArray(folders) ? folders : []).map((f) => String(f).toLowerCase()));
  return emails.filter((e) => e.provider !== 'gmail' && (!want.size || want.has(String(e.folder).toLowerCase())))
    .map((e) => ({ folder: e.folder, subject: e.subject, from: e.from, date: e.date, text: e.text, html: e.html }));
}

const reply = (json, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });
const bodyOf = (opts) => { try { return JSON.parse(opts?.body || '{}'); } catch { return {}; } };

/** The `fetch` the parser is handed: its three lookups answered here, anything else passed on. */
export async function parserFetch(url, opts) {
  const u = String(url);
  if (u === NAME_HOOK) {
    const { name, store } = bodyOf(opts);
    // No AI key on this server: the Make helper is still there, and is asked as before.
    if (!nameLookupConfigured()) return IO.fetch(url, opts);
    // Our own lookup could not answer (the model call failed): the Make helper is asked, as before.
    try { return reply(await styleByName(name, store)); }
    catch (e) { console.warn('[receipt-lookups] name lookup failed, asking the Make helper:', e.message); return IO.fetch(url, opts); }
  }
  if (u === UPC_PROXY) {
    try { return reply(await upcAnswer(bodyOf(opts).upc)); }
    catch (e) { console.warn('[receipt-lookups] upc:', e.message); return IO.fetch(url, opts); }
  }
  if (u === YAHOO_HOOK) {
    const { transaction_id: tid, folders } = bodyOf(opts);
    try { return reply(await yahooAnswer(tid, folders)); }
    catch (e) { console.warn('[receipt-lookups] yahoo:', e.message); return reply([], 200); }
  }
  return IO.fetch(url, opts);
}
