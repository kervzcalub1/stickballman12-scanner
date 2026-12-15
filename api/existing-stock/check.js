// Count Existing Stock → "Check against Shopify" (docs/context/existing-stock.md).
// POST /api/existing-stock/check { skus:[...] }     -> { ok, run }     start a run (200 SKUs at most)
// POST /api/existing-stock/check { resume: runId }  -> { ok, run }     check what a stopped run left
// GET  /api/existing-stock/check[?run=id]           -> { ok, run }     the run (the latest one by default)
// GET  /api/existing-stock/check?export=1&q=&site=&verdict= -> { ok, rows }   every checked SKU, for the CSV
// The work is done by the server (api/_lib/existing-check.js), one SKU at a time, READ-ONLY
// against Shopify; results are saved per SKU and the screen follows them live.
// Warehouse + admin. NOT the PH team (`existing` is PH-excluded).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getExistingCheckRun, listExistingStock, dbConfigured } from '../_lib/db.js';
import { startExistingCheck } from '../_lib/existing-check.js';
import { findInboundSite } from '../_lib/inbound-sites.js';
import { EXISTING_CHECK_MAX } from '../../src/lib/existingCheck.js';

const pub = (r) => (r ? { id: Number(r.id), status: r.status, total: r.total, done: r.done, failed: r.failed, startedBy: r.started_by, startedAt: r.started_at, finishedAt: r.finished_at } : null);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed; PH is refused
  if (!user) return;
  if (!rateLimit(req, req.method === 'POST' ? { windowMs: 60_000, max: 12 } : { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Please wait a moment before checking again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  try {
    if (req.method === 'GET') {
      const sp = new URL(req.url, 'http://x').searchParams;
      if (sp.get('export') === '1') {
        const siteRaw = (sp.get('site') || '').trim();
        if (siteRaw && !(await findInboundSite(siteRaw))) return send(res, 400, { ok: false, error: 'That location is not in the saved list.' });
        const verdict = ['not_listed', 'mismatch', 'match', 'error'].includes(sp.get('verdict')) ? sp.get('verdict') : null;
        const r = await listExistingStock({ q: (sp.get('q') || '').trim().slice(0, 80), site: siteRaw || null, verdict, limit: 5000, offset: 0 });
        return send(res, 200, { ok: true, rows: r.groups.filter((g) => g.check), total: r.total });
      }
      const id = Number(sp.get('run')) || null;
      return send(res, 200, { ok: true, run: pub(await getExistingCheckRun(id)) });
    }

    const body = await getJsonBody(req);
    const by = user.name || user.username || null;
    const resume = body.resume != null ? Number(body.resume) || null : null;
    const skus = (Array.isArray(body.skus) ? body.skus : []).filter((s) => typeof s === 'string').map((s) => s.trim().slice(0, 80)).filter(Boolean);
    if (resume == null && !skus.length) return send(res, 400, { ok: false, error: 'Tick at least one shoe to check.' });
    const r = await startExistingCheck({ skus, resume, by });
    if (r.busy) return send(res, 409, { ok: false, error: `A check is already running (${r.busy.done} of ${r.busy.total} done). Wait for it to finish.`, run: pub(r.busy) });
    if (r.missing) return send(res, 404, { ok: false, error: 'That check is not on record.' });
    if (r.empty) return send(res, 400, { ok: false, error: 'There is nothing left to check.' });
    if (r.tooMany) return send(res, 400, { ok: false, error: `That is ${r.tooMany} shoes. Check ${EXISTING_CHECK_MAX} at a time.` });
    return send(res, 200, { ok: true, run: pub(r.run) });
  } catch (e) {
    console.error('[existing-stock/check]', e.message);
    return send(res, 500, { ok: false, error: 'The Shopify check could not be started.' });
  }
}
