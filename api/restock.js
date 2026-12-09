// GET /api/restock?q=&state=&covered=1&limit=&view=fast  ->  { ok, rows, more, counts, snapshot, run, settings, canEdit }
//
// `snapshot` carries the window and numbers the saved rows were made with — the page labels
// them with those, never with settings changed since.
//
// The restock list (docs/context/restock.md): good sellers that are low or sold out, read
// from `restock_rows` — the table the server job fills. Read-only and cheap; a search looks
// at every shoe that sold in the window, good seller or not. `view=fast` = the Fast sellers
// tab: every good seller, the most sold first, low or not (a search narrows THAT list).
import { send, applySecurity, rateLimit, requireRole, isPrivileged } from './_lib/util.js';
import { dbConfigured, readRestockView } from './_lib/db.js';
import { readRestockRun, readRestockSettings, restockRunning, jobRow, snapshotOf } from './_lib/restock.js';
import { JOB_STATES } from '../src/lib/restock.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const u = new URL(req.url, 'http://x');
    const q = String(u.searchParams.get('q') || '').trim().slice(0, 80);
    const st = String(u.searchParams.get('state') || '');
    // Rows, counts and the note they were made with: ONE saved list (one database snapshot).
    const view = await readRestockView({ q, state: JOB_STATES.includes(st) ? st : '', covered: u.searchParams.get('covered') === '1', limit: u.searchParams.get('limit'), view: u.searchParams.get('view') === 'fast' ? 'fast' : '' });
    const snapshot = snapshotOf(view.snapshot);
    // Rows whose note cannot be read have no window to be labelled with. Better no list
    // than "sold 12" under a number of days we are guessing.
    if (view.rows.length && !snapshot) return send(res, 500, { ok: false, error: 'The saved restock list could not be read with its settings. Press Refresh to work it out again.' });
    // `settings` only says what the NEXT run will use; failing to read it must not hide a good list.
    const [run, settings] = await Promise.all([readRestockRun(), readRestockSettings().catch(() => null)]);
    return send(res, 200, {
      ok: true, rows: view.rows.map(jobRow).map(({ key, ...r }) => r), more: view.more, counts: view.counts,
      run: run ? { ...run, running: restockRunning(run) } : null,
      // `snapshot` = what the rows on screen were worked out with; `settings` = what the next run will use.
      snapshot, settings, canEdit: isPrivileged(user.role),
    });
  } catch (e) {
    console.error('[restock]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the restock list.' });
  }
}
