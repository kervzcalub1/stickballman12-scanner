// The "?" guide on four admin-side pages — Check Access, Settings, Merge duplicates, Deleted
// POs (docs/context/page-guide.md) — and the fixes the scenario QA asked for. Pure rules
// first, then a browser pass on each page. The browser tests answer EVERY call of the page
// themselves (`page.route`): no account, setting, supplier, batch or order is changed.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken, hashPassword } from '../api/_lib/util.js';
import { CHECK_ACCESS_HELP_ADMIN, CHECK_ACCESS_HELP_HOLDER, checkAccessHelpKey, checkAccessTourAdmin, checkAccessTourHolder } from '../src/lib/help/checkAccess.js';
import { SETTINGS_HELP, settingsHelpKey, settingsTour } from '../src/lib/help/settings.js';
import { MERGE_TOOLS_HELP, mergeToolsHelpKey, mergeToolsTour } from '../src/lib/help/mergeTools.js';
import { DELETED_POS_HELP, deletedPosHelpKey, deletedPosTour } from '../src/lib/help/deletedPos.js';
import { PRIVILEGES } from '../src/lib/constants.js';

loadEnv();
const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const everything = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('check access guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, rows: 5 };
  expect(checkAccessHelpKey({})).toBe('loading');
  expect(checkAccessHelpKey({ error: true })).toBe('load_error');
  expect(checkAccessHelpKey({ ...list, error: true, pending: true, capped: true })).toBe('error');
  expect(checkAccessHelpKey({ loaded: true, rows: 0, waiting: true })).toBe('empty');
  expect(checkAccessHelpKey({ ...list, capped: true, pending: true })).toBe('capped');
  expect(checkAccessHelpKey({ ...list, pending: true, resetAsked: true, waiting: true })).toBe('pending');
  expect(checkAccessHelpKey({ ...list, resetAsked: true, waiting: true })).toBe('reset_requested');
  expect(checkAccessHelpKey({ ...list, waiting: true })).toBe('telegram_waiting');
  expect(checkAccessHelpKey(list)).toBe('ready');
});

test('settings guide: the key follows the screen, in priority order', () => {
  expect(settingsHelpKey({})).toBe('loading');
  expect(settingsHelpKey({ loadError: true, marginError: true })).toBe('load_error');
  const on = { loaded: true };
  expect(settingsHelpKey({ ...on, marginError: true, shipError: true, shipSaved: true })).toBe('margin_error');
  expect(settingsHelpKey({ ...on, shipError: true, marginSaved: true })).toBe('ship_error');
  expect(settingsHelpKey({ ...on, marginSaved: true, shipSaved: true })).toBe('margin_saved');
  expect(settingsHelpKey({ ...on, shipSaved: true })).toBe('ship_saved');
  expect(settingsHelpKey(on)).toBe('ready');
});

test('merge duplicates guide: the key follows the screen, in priority order', () => {
  const k = (sup, bat) => mergeToolsHelpKey({ sup, bat });
  expect(mergeToolsHelpKey()).toBe('ready');
  expect(k({}, { hits: -1 })).toBe('ready');
  // A merge that failed with its preview still up comes before everything.
  expect(k({ error: true, preview: true }, { error: true, preview: true })).toBe('bat_merge_failed');
  expect(k({ error: true, preview: true }, { preview: true })).toBe('sup_merge_failed');
  // Then the merge that is one press away.
  expect(k({ preview: true }, { preview: true, source: true, hits: 3 })).toBe('bat_preview');
  expect(k({ preview: true, namesError: true }, { error: true })).toBe('sup_preview');
  expect(k({ error: true }, { error: true, source: true })).toBe('bat_refused');
  expect(k({ error: true, namesError: true }, { searchError: true })).toBe('sup_error');
  expect(k({ namesError: true }, { searchError: true })).toBe('names_failed');
  expect(k({}, { searchError: true, source: true })).toBe('search_failed');
  expect(k({ done: true }, { source: true, hits: 0 })).toBe('bat_pick_keep');
  expect(k({ done: true }, { hits: 0 })).toBe('bat_none');
  expect(k({ done: true }, { hits: 4, done: true })).toBe('bat_results');
  expect(k({ done: true }, { hits: -1, done: true })).toBe('bat_done');
  expect(k({ done: true }, { hits: -1 })).toBe('sup_done');
});

test('deleted POs guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, all: 4, rows: 4 };
  expect(deletedPosHelpKey({})).toBe('loading');
  expect(deletedPosHelpKey({ loadError: true })).toBe('load_error');
  expect(deletedPosHelpKey({ ...list, loadError: true, error: true })).toBe('load_error');
  expect(deletedPosHelpKey({ ...list, error: true, open: 'failed', restored: true })).toBe('error');
  expect(deletedPosHelpKey({ ...list, open: 'failed', capped: true })).toBe('open_failed');
  expect(deletedPosHelpKey({ loaded: true, all: 0, rows: 0 })).toBe('empty');
  expect(deletedPosHelpKey({ ...list, rows: 0, restored: true })).toBe('empty_search');
  expect(deletedPosHelpKey({ ...list, open: 'loading', restored: true })).toBe('open_loading');
  expect(deletedPosHelpKey({ ...list, open: 'recovered', capped: true })).toBe('open_recovered');
  expect(deletedPosHelpKey({ ...list, open: 'restored', restored: true })).toBe('open_restored');
  expect(deletedPosHelpKey({ ...list, open: 'archived', restored: true })).toBe('open');
  expect(deletedPosHelpKey({ ...list, restored: true, capped: true })).toBe('restored');
  expect(deletedPosHelpKey({ ...list, capped: true })).toBe('capped');
  expect(deletedPosHelpKey(list)).toBe('ready');
});

test('all four guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(CHECK_ACCESS_HELP_ADMIN, checkAccessTourAdmin);
  checkTexts(CHECK_ACCESS_HELP_HOLDER, checkAccessTourHolder);
  checkTexts(SETTINGS_HELP, settingsTour);
  checkTexts(MERGE_TOOLS_HELP, mergeToolsTour);
  checkTexts(DELETED_POS_HELP, deletedPosTour);
  // Both Check Access readers have the same situations.
  expect(Object.keys(CHECK_ACCESS_HELP_HOLDER)).toEqual(Object.keys(CHECK_ACCESS_HELP_ADMIN));
});

test('check access guide: quotes the real labels, never tells a holder to do an admin’s step, never shows a password', () => {
  const admin = everything(CHECK_ACCESS_HELP_ADMIN, checkAccessTourAdmin);
  const holder = everything(CHECK_ACCESS_HELP_HOLDER, checkAccessTourHolder);
  // The three privileges only an admin grants are named by their own labels: a renamed label fails here.
  for (const key of ['manage_access', 'connect_integrations', 'presell_listings']) {
    const label = PRIVILEGES.find((p) => p.key === key).label;
    expect(admin, label).toContain(`“${label}”`);
    expect(holder, label).toContain(`“${label}”`);
  }
  for (const b of ['“Approve”', '“Reject”', '“Reset password”', '“Delete”', '“Delete account”', '“Link Telegram”', '“Unlink”', '“Link to…”', '“↻ Try again”', '“pending”', '“approved”', '“rejected”', '“reset requested”', '“temp issued”'])
    expect(admin, b).toContain(b);
  // The holder is never offered the Admin role, and is told the three are not theirs to give.
  expect(admin).toContain('or “Admin”');
  expect(holder).not.toContain('or “Admin”');
  expect(holder).toContain('Only an admin can make somebody an admin.');
  expect(holder).toContain('only an admin gives them or takes them away');
  expect(holder).not.toContain('yours to give');
  // No password, no link and no token is ever written out.
  for (const text of [admin, holder]) {
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/password (is|was|of) [“"']/i);
    expect(text.toLowerCase()).not.toContain('token');
  }
});

test('settings guide never states the margin; the merge guide says there is no undo wherever a merge is one press away', () => {
  const settings = everything(SETTINGS_HELP, settingsTour);
  // The only percent the guide may write is the 0-to-200 range of the box.
  expect(settings).not.toMatch(/\d\s?%/);
  expect(settings).not.toMatch(/\b(12|15|20) percent\b/);
  for (const b of ['“Margin %”', '“Save margin”', '“Save address”', '“Preview”', '“↻ Try again”', '“✓ Saved”']) expect(settings, b).toContain(b);
  for (const k of ['bat_preview', 'sup_preview', 'bat_done', 'sup_done']) expect(MERGE_TOOLS_HELP[k].why, k).toContain('has no undo');
  expect(MERGE_TOOLS_HELP.ready.why).toContain('neither merge has an undo');
  for (const part of ['sup_preview', 'bat_preview', 'ready']) expect(JSON.stringify(mergeToolsTour(part)), part).toContain('has no undo');
  const merge = everything(MERGE_TOOLS_HELP, mergeToolsTour);
  for (const b of ['“Check”', '“Reset”', '“Merge them”', '“Cancel”', '“What moves”', '“Left untouched”', '“Merge away”', '“Keep”', '“Find a batch”']) expect(merge, b).toContain(b);
  const deleted = everything(DELETED_POS_HELP, deletedPosTour);
  for (const b of ['“⬇ Labels PDF”', '“↩ Restore”', '“⬇ CSV”', '“← All purchase orders”', '“Recovered”', '“Restored”', '“What survived”']) expect(deleted, b).toContain(b);
  // A button that is not on every order is never promised.
  for (const t of [...Object.values(DELETED_POS_HELP).flatMap((h) => h.steps)]) if (/Press “(⬇ Labels PDF|↩ Restore)”/.test(t)) expect(t, t).toContain('when it is shown');
});

// ---------------------------------------------------------------- Check Access (browser)
const ACCOUNTS = [
  { id: 990201, name: 'E2E Guide Newbie', username: 'e2e_guide_new', role: 'warehouse', status: 'pending', privileges: [] },
  { id: 990202, name: 'E2E Guide PH', username: 'e2e_guide_ph', role: 'ph_team', status: 'approved', privileges: [], reset_requested_at: '2026-12-28T15:00:00Z' },
  { id: 990203, name: 'E2E Guide Boss', username: 'e2e_guide_boss', role: 'admin', status: 'approved', privileges: [] },
  { id: 990204, name: 'E2E Guide Me', username: 'e2e_guide_me', role: 'ph_team', status: 'approved', privileges: ['manage_access'] },
];
// Any write the page tries is counted and answered here: nothing reaches the server.
async function stubAccess(page, state) {
  await page.route('**/api/admin/users', (route) => (state.fail ? route.fulfill(json({ ok: false, error: 'Server is down.' }, 500))
    : route.fulfill(json({ ok: true, users: state.users, telegramWaiting: state.waiting || [] }))));
  await page.route('**/api/admin/review', (route) => { state.writes.push(route.request().postDataJSON()); return route.fulfill(state.review || json({ ok: true })); });
  await page.route('**/api/admin/reset-password', (route) => { state.writes.push({ reset: true }); return route.fulfill(json({ ok: false, error: 'Stubbed: not reset.' }, 500)); });
}

test('Check Access (admin): a list that fails says so with a way to read again, and the "?" follows the list', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  const state = { fail: true, users: ACCOUNTS, writes: [] };
  await stubAccess(page, state);
  await page.goto('/access');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ca-load-failed')).toBeVisible();
  await expect(page.getByTestId('ca-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  state.fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('tr', { hasText: 'e2e_guide_new' })).toBeVisible();
  await expect(page.getByTestId('ca-error')).toHaveCount(0);
  // A sign-up waiting for a decision comes first.
  await expect(fab).toHaveAttribute('data-help', 'pending');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This account waits for your decision.');
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: /Each row is one account/ }).click();
  await expect(page.locator('[data-help="ready"]')).toContainText('or “Admin”');
  await page.keyboard.press('Escape');

  // Nobody is pending any more: the reset request is next; then the Telegram line; then the ordinary text.
  state.users = ACCOUNTS.slice(1);
  state.waiting = [{ telegram_user_id: 555000111, name: 'E2E Tapper', username: 'e2e_tapper', taps: 2 }];
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'reset_requested');
  state.users = ACCOUNTS.slice(2);
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'telegram_waiting');
  state.waiting = [];
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // A dialog of the page closes the guide, and a refused step turns the "?" red.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  const me = page.locator('tr', { hasText: 'e2e_guide_me' });
  await me.getByRole('button', { name: 'Delete' }).click();
  state.review = json({ ok: false, error: 'This account was not deleted: purchase orders, buying requests or cost presets are filed under it. Press “Reject” instead. That blocks the sign-in and keeps the records.' }, 409);
  await page.getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByTestId('ca-error')).toContainText('was not deleted');
  await expect(fab).toHaveAttribute('data-help', 'error');
  expect(state.writes).toEqual([{ userId: 990204, decision: 'delete' }]);
});

test('Check Access (a “Manage user access” holder): their own row and an admin’s row have no button the server would refuse', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  // The holder IS account 990204: the id comes from the signed token, as it does after a real sign-in.
  const me = { uid: 990204, username: 'e2e_guide_me', name: 'E2E Guide Me', role: 'ph_team' };
  await page.addInitScript(([tk, j]) => { sessionStorage.setItem('sb_session_token', tk); sessionStorage.setItem('sb_user', j); },
    [signToken(me), JSON.stringify({ username: me.username, name: me.name, role: me.role, privileges: ['manage_access'] })]);
  const state = { users: ACCOUNTS.slice(1), waiting: [{ telegram_user_id: 555000111, name: 'E2E Tapper', username: 'e2e_tapper', taps: 1 }], writes: [] };
  await stubAccess(page, state);
  await page.goto('/ph/access');
  const mine = page.locator('tr', { hasText: 'e2e_guide_me' });
  await expect(mine).toContainText('You can’t change your own account — ask an admin');
  await expect(mine.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(mine.locator('.role-select')).toBeDisabled();
  await expect(mine.getByRole('button', { name: 'Link Telegram' })).toBeDisabled();
  await expect(page.locator('tr', { hasText: 'e2e_guide_boss' }).getByRole('button', { name: 'Link Telegram' })).toBeDisabled();
  await expect(page.locator('tr', { hasText: 'e2e_guide_ph' }).getByRole('button', { name: 'Link Telegram' })).toBeEnabled();
  // "Link to…" offers only the accounts this person may change.
  await expect(page.locator('.tg-waiting select option')).toHaveText(['Link to…', 'E2E Guide PH (e2e_guide_ph)']);
  // The holder's guide never offers the Admin role.
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'reset_requested');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: /Each row is one account/ }).click();
  const ready = page.locator('[data-help="ready"]');
  await expect(ready).toContainText('Only an admin can make somebody an admin.');
  await expect(ready).not.toContainText('or “Admin”');
  expect(state.writes).toEqual([]);
});

test('deleting an account that records are filed under says why and what to do instead (API)', async ({ request }) => {
  // Two E2E rows of our own, made and removed here; no existing account is touched.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const stamp = `${Date.now()}`.slice(-7);
  let uid; let poId;
  try {
    uid = Number((await pool.query(`INSERT INTO users (name, username, pass_hash, role, status, privileges) VALUES ($1,$2,$3,'supplier','approved','{}') RETURNING id`,
      ['E2E Guide Supplier', `e2e_guide_sup_${stamp}`, hashPassword('e2e-not-used')])).rows[0].id);
    poId = (await pool.query(`INSERT INTO purchase_orders (po_code, supplier_name, supplier_user_id) VALUES ($1,$2,$3) RETURNING id`, [`E2E-GUIDE-${stamp}`, 'E2E Guide Supplier', uid])).rows[0].id;
    const admin = signToken({ uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' });
    const r = await request.post('/api/admin/review', { headers: { Authorization: `Bearer ${admin}` }, data: { userId: uid, decision: 'delete' } });
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toContain('Press “Reject” instead');
    expect((await pool.query('SELECT 1 FROM users WHERE id = $1', [uid])).rows).toHaveLength(1);
  } finally {
    if (poId) await pool.query('DELETE FROM purchase_orders WHERE id = $1', [poId]);
    if (uid) await pool.query('DELETE FROM users WHERE id = $1', [uid]);
    await pool.end();
  }
});

// ---------------------------------------------------------------- Settings (browser)
const SHIP = { name: 'E2E Warehouse', street: '1 Guide Street', city: 'Lancaster', state: 'PA', zip: '17601', phone: '', email: '' };
async function stubSettings(page, state) {
  await page.route('**/api/settings', (route) => {
    if (route.request().method() === 'POST') { state.writes.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true, priceMarkupPct: 33, repriced: 4, shipTo: SHIP })); }
    return state.fail ? route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)) : route.fulfill(json({ ok: true, priceMarkupPct: 33, shipTo: SHIP }));
  });
  await page.route('**/api/mail/accounts*', (route) => route.fulfill(json({ ok: true, accounts: [], providers: [{ key: 'gmail', label: 'Gmail' }, { key: 'yahoo', label: 'Yahoo' }], canStore: true, direct: false, autoMinutes: 0 })));
}

test('Settings: a failed read keeps both forms closed; an emptied margin box is refused, never saved as 0', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  const state = { fail: true, writes: [] };
  await stubSettings(page, state);
  await page.goto('/settings');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('set-load-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  // Nothing can be saved over the real settings from a page that never read them.
  await expect(page.getByRole('button', { name: 'Save margin' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save address' })).toBeDisabled();
  state.fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('[data-guide="margin"] input')).toHaveValue('33');
  await expect(page.locator('[data-guide="ship-to"] input').first()).toHaveValue('E2E Warehouse');
  await expect(page.getByTestId('set-load-failed')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('The margin turns the Global Indicator into the Final price.');
  await page.keyboard.press('Escape');

  // Emptied box: refused with the reason, the preview shows no number, nothing is sent.
  await page.locator('[data-guide="margin"] input').fill('');
  await expect(page.locator('[data-guide="margin"]')).toContainText('GI + —%');
  await page.locator('[data-guide="margin"] form').evaluate((f) => f.requestSubmit());
  await expect(page.getByTestId('set-error')).toContainText('Enter a margin between 0 and 200%.');
  await expect(fab).toHaveAttribute('data-help', 'margin_error');
  expect(state.writes).toEqual([]);
  await page.locator('[data-guide="margin"] input').fill('33');
  await page.getByRole('button', { name: 'Save margin' }).click();
  await expect(page.getByTestId('set-margin-saved')).toContainText('re-priced 4 unlisted items');
  await expect(fab).toHaveAttribute('data-help', 'margin_saved');
  expect(state.writes).toEqual([{ priceMarkupPct: 33 }]);
});

test('Settings is an admin’s page: a warehouse account that types the address gets Home', async ({ page }) => {
  test.slow();
  await loginAs(page, 'warehouse');
  await page.goto('/settings');
  // Home has a "?" of its own, so the proof is that the one on screen is not Settings'.
  await expect.poll(() => page.getByTestId('page-guide').getAttribute('data-help')).toMatch(/^(loading|attention|backlog|clear)$/);
  await expect(page.getByRole('button', { name: 'Save margin' })).toHaveCount(0);
});

// ---------------------------------------------------------------- Merge duplicates (browser)
const B = (id, code, n) => ({ id, batch_code: code, item_count: n, status: 'completed', tracking_number: `1ZE2EGUIDE${id}`, kind: 'receiving' });
test('Merge duplicates: failed reads say so with a way forward, 8 results are said to be 8, and the "?" follows each step', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'superadmin');
  const state = { namesFail: true, searchFail: true, merges: [] };
  await page.route('**/api/suppliers*', (route) => (state.namesFail ? route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)) : route.fulfill(json({ ok: true, suppliers: ['E2E Guide A', 'E2E Guide B'] }))));
  await page.route('**/api/batches/list*', (route) => (state.searchFail ? route.fulfill(json({ ok: false, error: 'Server is down.' }, 500))
    : route.fulfill(json({ ok: true, batches: Array.from({ length: 10 }, (_, i) => B(990300 + i, `B-E2EG-${i}`, i + 1)) }))));
  await page.route('**/api/admin/merge-suppliers*', (route) => {
    if (route.request().method() === 'POST') { state.merges.push('suppliers'); return route.fulfill(json({ ok: false, error: 'The merge could not be completed.' }, 500)); }
    return route.fulfill(json({ ok: true, preview: { from: 'E2E Guide A', to: 'E2E Guide B', batches: 2, units: 14, pos: 1, inList: true, accounts: [], presets: [] } }));
  });
  await page.route('**/api/admin/merge-batches*', (route) => {
    if (route.request().method() === 'POST') { state.merges.push(route.request().postDataJSON()); return route.fulfill(json({ ok: false, error: 'The merge could not be completed.' }, 500)); }
    return route.fulfill(json({ ok: true, preview: { source: B(990300, 'B-E2EG-0', 1), target: B(990301, 'B-E2EG-1', 2), boxes: [], loose: 1, units: 1, looseGoesTo: { kind: 'stays-loose' } } }));
  });
  await page.goto('/merge');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('mg-names-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'names_failed');
  state.namesFail = false;
  await page.getByTestId('mg-names-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('mg-names-failed')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // Suppliers: the preview is the last stop before a merge with no undo.
  const sup = page.locator('[data-guide="merge-suppliers"]');
  await sup.locator('select').first().selectOption('E2E Guide A');
  await sup.locator('select').nth(1).selectOption('E2E Guide B');
  await sup.getByRole('button', { name: 'Check' }).click();
  await expect(sup.locator('.merge-preview')).toContainText('2 batches');
  await expect(fab).toHaveAttribute('data-help', 'sup_preview');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('A supplier merge has no undo.');
  await page.keyboard.press('Escape');
  await sup.getByRole('button', { name: 'Merge E2E Guide A into E2E Guide B' }).click();
  await expect(page.getByTestId('mg-sup-error')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'sup_merge_failed');
  // Choosing a name again takes the preview and the old red line away.
  await sup.locator('select').first().selectOption('');
  await expect(sup.locator('.merge-preview')).toHaveCount(0);
  await expect(page.getByTestId('mg-sup-error')).toHaveCount(0);

  // Batches: a search that fails is its own line, and goes when a search works.
  const bat = page.locator('[data-guide="merge-batches"]');
  await bat.getByLabel('Find a batch by code or tracking number').fill('B-E2EG');
  await expect(page.getByTestId('mg-search-failed')).toBeVisible();
  state.searchFail = false;
  await page.getByRole('button', { name: /Search again/ }).click();
  await expect(bat.locator('.merge-hit')).toHaveCount(8);
  await expect(page.getByTestId('mg-search-failed')).toHaveCount(0);
  await expect(page.getByTestId('mg-more-hits')).toContainText('Only the first 8 batches are shown.');
  await bat.locator('.merge-hit').first().click();
  await expect(bat.locator('[data-guide="merge-picked"]')).toContainText('Merge away: B-E2EG-0');
  await bat.locator('.merge-hit').nth(1).click();
  await expect(bat.locator('.merge-preview')).toContainText('stay unboxed');
  await expect(fab).toHaveAttribute('data-help', 'bat_preview');
  // The last question is a dialog; when the merge fails it closes, so the red line is not behind it.
  await bat.getByRole('button', { name: 'Merge B-E2EG-0 into B-E2EG-1' }).click();
  await page.getByRole('button', { name: 'Merge them' }).click();
  await expect(page.getByTestId('mg-bat-error')).toContainText('could not be completed');
  await expect(page.getByRole('button', { name: 'Merge them' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'bat_merge_failed');
  expect(state.merges).toEqual(['suppliers', { source: 990300, target: 990301 }]);
  // Letting the first batch go clears the second one too.
  await bat.getByRole('button', { name: 'Reset' }).click();
  await bat.locator('.merge-hit').first().click();
  await bat.locator('.merge-hit').first().click();
  await expect(bat.locator('[data-guide="merge-picked"]')).toContainText('Keep: —');
});

// ---------------------------------------------------------------- Deleted POs (browser)
const DPO = { id: 990401, po_id: 990411, po_code: 'PO-E2EG-1', supplier_name: 'E2E Guide Supplier', tag_code: 'GUIDE', status: 'draft', box_count: 1, unit_count: 2,
  po_created_by: 'E2E PH', po_created_at: '2026-12-27T15:00:00Z', reason: 'raised twice', deleted_by: 'E2E PH', deleted_by_role: 'ph_team', deleted_at: '2026-12-28T15:00:00Z',
  restored_at: null, restored_by: null, is_recovered: false, labels_key: null };
const DPO_OLD = { ...DPO, id: 990402, po_id: 990412, po_code: 'PO-E2EG-2', is_recovered: true, reason: null };

test('Deleted POs: a list or an order that fails says so with a way to read again, and the "?" follows the open order', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const state = { fail: true, detailFail: true, writes: [] };
  await page.route('**/api/po/deleted*', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST') { state.writes.push(route.request().postDataJSON()); return route.fulfill(json({ ok: false, error: 'PO-E2EG-1 exists again, so it can\'t be restored over it.' }, 409)); }
    if (url.searchParams.get('id')) {
      if (state.detailFail) return route.fulfill(json({ ok: false, error: 'Server is down.' }, 500));
      const old = url.searchParams.get('id') === '990402';
      return route.fulfill(json({ ok: true, row: old ? { ...DPO_OLD, po_json: null, children: {}, recovered: { summary: 'Only its labels file survived.' } }
        : { ...DPO, po_json: { order_kind: 'shoes', raised_by: 'ph' }, children: { po_boxes: [{ id: 1, box_number: 1, tracking_number: '1ZE2EGUIDE1', status: 'pending' }], po_lines: [], po_comments: [] } } }));
    }
    return state.fail ? route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)) : route.fulfill(json({ ok: true, rows: [DPO, DPO_OLD] }));
  });
  await page.goto('/ph/po-status?view=deleted');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('dp-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('dp-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  state.fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  const row = page.locator('.dpo-row', { hasText: 'PO-E2EG-1' });
  await expect(row).toContainText('Reason: raised twice');
  await expect(page.getByTestId('dp-load-failed')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // An order that does not open says so inside the order, with its own way to read again.
  await row.locator('.dpo-head').click();
  await expect(page.getByTestId('dp-detail-failed')).toContainText('This order was not opened.');
  await expect(fab).toHaveAttribute('data-help', 'open_failed');
  state.detailFail = false;
  await page.getByTestId('dp-detail-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(row).toContainText('1ZE2EGUIDE1');
  await expect(fab).toHaveAttribute('data-help', 'open');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These act on the open order.');
  await page.keyboard.press('Escape');

  // A refused restore: the red line, the dialog gone, the "?" red. Nothing else was sent.
  await row.getByRole('button', { name: '↩ Restore' }).click();
  await page.getByRole('dialog', { name: 'Restore PO-E2EG-1' }).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('dp-error')).toContainText('exists again');
  await expect(fab).toHaveAttribute('data-help', 'error');
  expect(state.writes).toEqual([{ id: 990401, restore: true }]);

  // An order from before the archive has no Restore, and the guide says why.
  await page.reload();
  const old = page.locator('.dpo-row', { hasText: 'PO-E2EG-2' });
  await old.locator('.dpo-head').click();
  await expect(old).toContainText('Only its labels file survived.');
  await expect(old.getByRole('button', { name: '↩ Restore' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'open_recovered');
  await page.getByLabel('Search deleted purchase orders').fill('zzzz-nothing');
  await expect(page.getByTestId('dp-empty')).toContainText('Nothing matches that search.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
});
