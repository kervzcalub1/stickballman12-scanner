// Count Existing Stock → "Check against Shopify" (docs/context/existing-stock.md).
// The run is done HERE, on the server, one SKU at a time: a person ticks SKUs and presses the
// button, the request answers at once with the run, and the results land in
// `existing_shopify_checks` as they come (the screen follows live). READ-ONLY against Shopify.
//
// Shopify is read exactly the way Inventory's 🛍 Check Shopify and Stock Check read it
// (`readShopify` -> `shopifyLiveForStyle` -> `shopifyHoldings`): same matching, no second one.
// Pacing: one SKU, then a gap (EXISTING_CHECK_GAP_MS, 500 ms) - a SKU is one Shopify call per
// style code. A throttled read waits and is tried twice more. A SKU Shopify could not be read
// for is saved as "could not check" - never as "not listed".
import {
  existingCheckCounts, saveExistingCheck, createExistingCheckRun, getExistingCheckRun,
  stepExistingCheckRun, closeExistingCheckRun, touchExistingCheckRun,
} from './db.js';
import { readShopify } from './stock-check.js';
import { shopifyHoldings } from '../../src/lib/shopifyCheck.js';
import { skuVerdict, EXISTING_CHECK_MAX } from '../../src/lib/existingCheck.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gapMs = () => Math.max(0, Number(process.env.EXISTING_CHECK_GAP_MS ?? 500));
export const skuKeyOf = (s) => String(s || '').trim().toUpperCase();

// TESTS ONLY: a fake Shopify on localhost stands in for the live read, so the suite never
// asks the real store. It answers what `shopifyLiveForStyle` answers ({ variants } | { error })
// and everything after it (holdings, matching, verdicts) is the real code. Refused in production.
const fakeUrl = () => (process.env.NODE_ENV === 'production' ? '' : (process.env.EXISTING_CHECK_SHOPIFY_URL || ''));
async function readFake(sku) {
  const codes = [...new Set(String(sku).split('/').map((c) => c.trim().toUpperCase()).filter(Boolean))].slice(0, 4);
  const variants = [];
  for (const c of codes) {
    let d;
    try { d = await (await fetch(`${fakeUrl()}?code=${encodeURIComponent(c)}`)).json(); }
    catch (e) { return { products: [], error: `Shopify could not be reached (${e.message}).` }; }
    if (d.error) return { products: [], error: d.error };
    variants.push(...(d.variants || []));
  }
  return { products: shopifyHoldings(variants) };
}

async function readForCheck(sku) {
  const read = fakeUrl() ? readFake : readShopify;
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { r = await read(sku); } catch (e) { r = { products: [], error: e.message || 'Shopify could not be read.' }; }
    if (!r.error || !/throttl|busy/i.test(r.error)) return r;
    await sleep(Math.min(8000, 1500 * 2 ** attempt) * (gapMs() / 500 || 0.02));
  }
  return r;
}

/** Check ONE SKU and save the answer. -> the saved verdict. */
export async function checkExistingSku(sku, { runId = null, by = null } = {}) {
  const key = skuKeyOf(sku);
  const counts = await existingCheckCounts(key);
  const shop = await readForCheck(sku);
  const verdict = skuVerdict(counts, shop);
  // Keep only what the screen says about the listings: title, status, in-stock total.
  const products = (shop.products || []).map((p) => ({ title: p.title, status: p.status, total: p.total }));
  await saveExistingCheck({ skuKey: key, sku: String(sku).trim(), verdict, products, runId, by });
  return verdict;
}

const running = new Set();
async function work(run, by) {
  if (running.has(run.id)) return;
  running.add(run.id);
  // Heartbeat: one SKU can take longer than the 90 s after which a silent run reads as
  // stopped (several style codes, throttled retries). While this worker is alive, it says so.
  const beat = setInterval(() => { touchExistingCheckRun(run.id).catch(() => {}); }, 20_000);
  beat.unref?.();
  try {
    for (let i = 0; i < run.skus.length; i++) {
      let failed = false;
      try { failed = (await checkExistingSku(run.skus[i], { runId: run.id, by })).rollup === 'error'; }
      catch (e) {
        failed = true;
        console.error('[existing-check]', run.skus[i], e.message);
        await saveExistingCheck({ skuKey: skuKeyOf(run.skus[i]), sku: run.skus[i], verdict: { rollup: 'error', text: 'Could not check', error: 'The check failed on our side. Try again.', sizes: [] }, runId: run.id, by }).catch(() => {});
      }
      // The run was closed under us (someone pressed "Check the rest"): stop, they have the rest.
      if (!(await stepExistingCheckRun(run.id, { failed }))) return;
      if (i < run.skus.length - 1) await sleep(gapMs());
    }
    await stepExistingCheckRun(run.id, { finish: true });
  } catch (e) {
    console.error('[existing-check] run', run.id, e.message);
  } finally { clearInterval(beat); running.delete(run.id); }
}

/**
 * Start a run for these SKUs (already cleaned by the caller), or for what a stopped run left.
 * One run at a time (held by the DB, see createExistingCheckRun): -> { busy: run } when one is going.  -> { run } otherwise; the work
 * carries on after this returns.
 */
export async function startExistingCheck({ skus = [], resume = null, by = null }) {
  const last = await getExistingCheckRun();
  if (last && last.status === 'running') return { busy: last };
  let list = [...new Map(skus.map((s) => [skuKeyOf(s), String(s).trim()])).values()].filter(Boolean);
  if (resume != null) {
    const old = await getExistingCheckRun(resume);
    if (!old) return { missing: true };
    if (old.status === 'stopped') await closeExistingCheckRun(old.id);
    list = (old.skus || []).slice(old.done);
  }
  if (!list.length) return { empty: true };
  if (list.length > EXISTING_CHECK_MAX) return { tooMany: list.length };
  // The claim is made in the database (one 'running' row at most), so two presses, or two
  // server processes, cannot both start: the loser is told a check is running.
  const run = await createExistingCheckRun(list, by);
  if (!run) return { busy: (await getExistingCheckRun()) || { done: 0, total: list.length } };
  work(run, by);   // not awaited: the request answers now, the screen follows the run
  return { run };
}
