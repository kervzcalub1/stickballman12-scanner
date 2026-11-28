// The KicksCrew read (docs/context/kickscrew.md): our listings → kc_listings, then the catalogue
// answers the compare still needs → kc_catalog. Read-only on KicksCrew. State in app_settings
// (`kc_sync`), which is also what tells an open page to re-read.
import { getSetting, setSetting, replaceKcListings, listKcListings, listKcCatalog, saveKcCatalog, listShopifyVariantsForKc } from './db.js';
import { kcConfigured, kcListAllListings, kcProduct } from './kickscrew.js';
import { kcCatalogWanted } from '../../src/lib/kicksCrew.js';
import crypto from 'node:crypto';

export const KC_SYNC_KEY = 'kc_sync';
const STALE_MS = 10 * 60 * 1000;
// The first read asks about every model we list (its gender decides how a bare size is read)
// — several hundred, once; after that only what is new or stale.
const CATALOG_PER_RUN = 1500;

export async function readKcSync(key = KC_SYNC_KEY) {
  try { return JSON.parse((await getSetting(key)) || 'null'); } catch { return null; }
}
export const kcSyncRunning = (s) => s?.state === 'running' && Date.now() - Date.parse(s.startedAt) < STALE_MS;

let inFlight = null;
// `io` lets a test stand in for KicksCrew (and keep its state under its own key).
export function runKcSync({ by = 'auto', io = null, key = KC_SYNC_KEY } = {}) {
  if (inFlight) return inFlight;
  inFlight = sync({ by, key, io: io || { list: kcListAllListings, product: kcProduct, configured: kcConfigured } })
    .finally(() => { inFlight = null; });
  return inFlight;
}

async function sync({ by, io, key }) {
  const startedAt = new Date().toISOString();
  const prev = await readKcSync(key);
  const keep = prev?.lastOk ? { lastOk: prev.lastOk } : {};
  if (!io.configured()) { const s = { state: 'error', error: 'KicksCrew is not set up (no CREWSUPPLY_API_KEY).', at: startedAt, ...keep }; await setSetting(key, JSON.stringify(s), by); return s; }
  await setSetting(key, JSON.stringify({ state: 'running', startedAt, by, ...keep }), by);
  try {
    const { rows, total } = await io.list();
    // Belt and braces: the reader already refuses an incomplete read; never delete on one.
    if (!Array.isArray(rows) || typeof total !== 'number' || !Number.isInteger(total) || rows.length !== total) throw new Error(`KicksCrew read incomplete (${rows?.length} of ${total}) — kept the previous copy.`);
    // The marker must be unique to THIS run: two processes starting in the same millisecond
    // would otherwise share one, and the second's cleanup would keep the first's rows.
    const saved = await (io.replace || replaceKcListings)(rows, `${startedAt}#${crypto.randomUUID()}`, { readAt: startedAt });
    // Catalogue: only what the compare needs, oldest answers first refreshed by age rules.
    const wanted = kcCatalogWanted({ shopify: await listShopifyVariantsForKc(), listings: await listKcListings(), catalog: await listKcCatalog() });
    const want = wanted.slice(0, CATALOG_PER_RUN);
    let asked = 0; let missing = 0; let i = 0;
    const worker = async () => {
      while (i < want.length) {
        const w = want[i++];
        const p = await io.product(w.model_no).catch(() => null);
        // Paced: several hundred lookups in a burst got the whole account rate-limited
        // (429 on the NEXT listing read, 2026-11-29). Two at a time, a short breath between.
        if (io.pace !== 0) await new Promise((ok) => setTimeout(ok, io.pace ?? 150));
        if (!p) continue;                                   // could not tell — ask again next time
        await saveKcCatalog({ style_key: w.style_key, model_no: p.model_no || w.model_no, found: p.found, title: p.title, gender: p.gender, sizes: p.sizes });
        asked++; if (!p.found) missing++;
      }
    };
    await Promise.all(Array.from({ length: 2 }, worker));
    const lastOk = { at: new Date().toISOString(), by, listings: saved.saved, removed: saved.removed, catalogAsked: asked, catalogMissing: missing, catalogLeft: Math.max(0, wanted.length - asked), seconds: Math.round((Date.now() - Date.parse(startedAt)) / 1000) };
    const s = { state: 'ok', lastOk };
    await setSetting(key, JSON.stringify(s), by);
    return s;
  } catch (e) {
    // Keep whatever is the last good read NOW — a newer run may have succeeded while this
    // one was failing; its result must not be replaced by the one this run saw at its start.
    const cur = await readKcSync(key).catch(() => null);
    const keepNow = cur?.lastOk ? { lastOk: cur.lastOk } : keep;
    const s = { state: 'error', error: String(e.message || e).slice(0, 300), at: new Date().toISOString(), ...keepNow };
    await setSetting(key, JSON.stringify(s), by);
    return s;
  }
}
