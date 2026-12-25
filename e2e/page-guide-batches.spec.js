// The "?" guide on the Batches page (list + one batch) (docs/context/page-guide.md), and the
// fixes the scenario QA asked for. Pure rules first, then a browser pass.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { BATCHES_HELP, batchesHelpKey, batchesTour } from '../src/lib/help/batches.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
test.afterAll(async () => { await pool.end(); });

const sentence = (t) => /[.?!”]$/.test(t);

test('batches guide: the key follows the screen, in priority order', () => {
  const l = { view: 'list', loaded: true, open: 3, recent: 20 };
  expect(batchesHelpKey(l)).toBe('list');
  expect(batchesHelpKey({ view: 'list' })).toBe('list_loading');
  expect(batchesHelpKey({ view: 'list', listError: true })).toBe('list_error');
  expect(batchesHelpKey({ ...l, error: true, listError: true })).toBe('error');
  expect(batchesHelpKey({ ...l, listError: true, searching: true })).toBe('list_error');
  expect(batchesHelpKey({ ...l, datesBackwards: true, filtering: true })).toBe('dates_backwards');
  expect(batchesHelpKey({ ...l, searching: true, searchError: true, hits: 2 })).toBe('search_error');
  expect(batchesHelpKey({ ...l, searching: true, hits: 2, filtering: true })).toBe('search');
  expect(batchesHelpKey({ ...l, searching: true, searchBusy: true })).toBe('search_busy');
  expect(batchesHelpKey({ ...l, searching: true })).toBe('search_none');
  expect(batchesHelpKey({ ...l, filtering: true, auditPending: true, canAudit: true })).toBe('filtered');
  expect(batchesHelpKey({ ...l, auditPending: true, canAudit: true })).toBe('audit_waiting');
  expect(batchesHelpKey({ ...l, auditPending: true, canAudit: false, readOnly: true })).toBe('list_view_only');

  const b = { view: 'batch', isOpen: true, boxes: 3, items: 9, canAudit: true };
  expect(batchesHelpKey(b)).toBe('batch_open');
  expect(batchesHelpKey({ ...b, pendingBoxes: 1 })).toBe('batch_open_pending');
  expect(batchesHelpKey({ ...b, isOpen: false })).toBe('batch_done');
  expect(batchesHelpKey({ ...b, readOnly: true })).toBe('batch_view_only');
  expect(batchesHelpKey({ ...b, error: true, auditPending: true })).toBe('error');
  expect(batchesHelpKey({ ...b, auditPending: true, unlinked: true, trackingMatch: true })).toBe('batch_audit');
  expect(batchesHelpKey({ ...b, auditPending: true, auditHeldByOther: true })).toBe('batch_audit_held');
  expect(batchesHelpKey({ ...b, auditPending: true, canAudit: false })).toBe('batch_audit_view');
  expect(batchesHelpKey({ ...b, unlinked: true, trackingMatch: true, merged: true })).toBe('batch_link_hint');
  expect(batchesHelpKey({ ...b, merged: true })).toBe('batch_merged');
});

test('batches guide: every text is a complete sentence, every step names what it lights up', () => {
  for (const [k, h] of Object.entries(BATCHES_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = batchesTour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
  }
  expect(batchesTour('batch_audit')[0].hl).toBe('The audit');
  expect(batchesTour('list')[0].hl).toBe('The lists did not load');   // skipped when not on the screen
});

test('renumber: a box never takes the place of a waiting box that carries a different tracking number', async ({ request }) => {
  const N = String(Date.now()).slice(-6);
  const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
  const auth = { authorization: `Bearer ${signToken(WH)}`, 'content-type': 'application/json' };
  const [{ id: batchId }] = await q(`INSERT INTO batches (kind, supplier_name, status, created_by, date_received, expected_boxes) VALUES ('receiving', 'E2E Renumber Guard', 'open', 'e2e', current_date, 3) RETURNING id`);
  try {
    const [b1, b2, b3] = await q(`INSERT INTO batch_boxes (batch_id, box_number, status, tracking_number, created_by) VALUES
      ($1, 1, 'pending', $2, 'e2e'), ($1, 2, 'pending', $3, 'e2e'), ($1, 3, 'pending', NULL, 'e2e') RETURNING id`, [batchId, `RNA${N}`, `RNB${N}`]);
    const call = async (boxId, boxNumber) => { const r = await request.post('/api/batches/renumber-box', { headers: auth, data: { batchId, boxId, boxNumber } }); return { status: r.status(), ...(await r.json()) }; };
    // Box 1 (tracking A) onto box 2 (tracking B): refused, both stay.
    const bad = await call(b1.id, 2);
    expect(bad.ok).toBeFalsy();
    expect(bad.error).toContain('Nothing was changed');
    expect((await q('SELECT count(*)::int AS n FROM batch_boxes WHERE batch_id = $1', [batchId]))[0].n).toBe(3);
    // Box 1 onto box 3 (an empty slot with no number of its own): absorbed, as before.
    const ok = await call(b1.id, 3);
    expect(ok.ok).toBe(true);
    const rows = await q('SELECT box_number, tracking_number FROM batch_boxes WHERE batch_id = $1 ORDER BY box_number', [batchId]);
    expect(rows.map((r) => [Number(r.box_number), r.tracking_number])).toEqual([[2, `RNB${N}`], [3, `RNA${N}`]]);
    expect(b2.id && b3.id).toBeTruthy();
  } finally {
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [batchId]);
    await q('DELETE FROM batches WHERE id = $1', [batchId]);
  }
});

test('the "?" on Batches follows the screen; a batch that cannot be read never shows the list in its place', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/batches');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByRole('heading', { name: /Recent batches/ })).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(list|audit_waiting)$/);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');

  // A search with no match: said, and the "?" turns to it.
  await page.getByRole('searchbox').fill('zzz-no-such-batch-zzz');
  await expect(page.getByTestId('batch-no-match')).toBeVisible({ timeout: 15_000 });
  await expect(fab).toHaveAttribute('data-help', 'search_none');

  // A search that FAILS is not "no batch matches".
  await page.route('**/api/batches/list*', (route) => (new URL(route.request().url()).searchParams.get('q')
    ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }) : route.continue()));
  await page.getByRole('searchbox').fill('zzz-no-such-batch-zzy');
  await expect(page.getByTestId('batch-search-error')).toContainText('does not mean there is no such batch');
  await expect(page.getByTestId('batch-no-match')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'search_error');
  await page.unroute('**/api/batches/list*');

  // A batch address that cannot be read: its own screen with a way back, never the list.
  await page.goto('/batches?b=999999999');
  await expect(page.getByTestId('batch-load-error')).toContainText('could not be loaded');
  await expect(page.getByRole('heading', { name: /Recent batches/ })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'batch_error');

  // Filters that match nothing no longer say "No closed batches yet."
  await page.goto('/batches?from=2001-01-01&to=2001-01-02');
  await expect(page.getByTestId('batch-recent-empty')).toHaveText('No finished batch matches the filters above.');
  await expect(fab).toHaveAttribute('data-help', 'filtered');
});
