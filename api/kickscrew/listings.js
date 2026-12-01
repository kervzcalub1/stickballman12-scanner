// GET  /api/kickscrew/listings -> { ok, rows, summary, sync, configured, auto, shopifyAt }
//   Every Shopify shoe + size against our KicksCrew listings, one status each (src/lib/kicksCrew.js).
//   Read from the server's copies (kc_listings, kc_catalog, shopify_listing_variants) — no call to
//   KicksCrew or Shopify per view.
// POST /api/kickscrew/listings -> { ok, started }   re-read KicksCrew now, in the background
// PH + admin. Read-only. docs/context/kickscrew.md
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, listKcListings, listKcCatalog, listShopifyVariantsForKc, listKcOverrides } from '../_lib/db.js';
import { kcConfigured, kcSendEnabled } from '../_lib/kickscrew.js';
import { shopifyAdminStore } from '../_lib/shopify.js';
import { runKcSync, readKcSync, kcSyncRunning } from '../_lib/kickscrew-sync.js';
import { kcWorkerEnabled } from '../_lib/kickscrew-worker.js';
import { kcCompare, kcApplyOverrides } from '../../src/lib/kicksCrew.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  if (req.method === 'GET') {
    try {
      const [raw, listings, catalog, overrides] = await Promise.all([listShopifyVariantsForKc(), listKcListings(), listKcCatalog(), listKcOverrides()]);
      // Corrections kept on this page (kc_overrides): Shopify is read as if it said so.
      const shopify = kcApplyOverrides(raw, overrides);
      const { rows, summary } = kcCompare({ shopify, listings, catalog });
      return send(res, 200, { ok: true, rows, summary, sync: await readKcSync(), configured: kcConfigured(), sendEnabled: kcSendEnabled(), auto: kcWorkerEnabled(), shopifyVariants: shopify.length, adminStore: shopifyAdminStore() });
    } catch (e) {
      console.error('[kickscrew/listings]', e.message);
      return send(res, 500, { ok: false, error: 'Could not build the KicksCrew compare.' });
    }
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!kcConfigured()) return send(res, 503, { ok: false, error: 'KicksCrew isn’t set up on this server (no CREWSUPPLY_API_KEY).' });
  const s = await readKcSync();
  if (kcSyncRunning(s)) return send(res, 409, { ok: false, error: `${s.by && s.by !== 'auto' ? s.by : 'The server'} is reading KicksCrew right now.` });
  runKcSync({ by: user.name || user.username || '' }).catch((e) => console.error('[kickscrew] sync', e.message));
  return send(res, 200, { ok: true, started: true });
}
