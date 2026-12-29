// The "?" guide on SHEIN → "Shoes on SHEIN" (the Listings section; docs/context/page-guide.md), and
// the fixes its scenario QA asked for. Pure rules first, then browser passes.
// EVERY /api/shein/* call is answered here with page.route: no test reaches SHEIN, Shopify or the
// local SHEIN Listings rows (this section works on a live seller account).
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { SHEIN_LISTINGS_HELP_SEND, SHEIN_LISTINGS_HELP_VIEW, sheinListingsHelpKey, sheinListingsTourSend, sheinListingsTourView } from '../src/lib/help/sheinListings.js';
import { STATUSES, STATUS_CODES } from '../src/lib/sheinListings.js';
import { JOB_WORDS, TERMS } from '../src/lib/sheinWords.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(steps.every(Boolean), k).toBeTruthy();
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('SHEIN listings guide: the key follows the screen, in priority order', () => {
  const k = sheinListingsHelpKey;
  const on = { loaded: true, connected: true, tab: 'products', rows: 3 };
  expect(k({})).toBe('loading');
  expect(k({ error: true })).toBe('load_error');
  // What the person is doing (ticked shoes) wins over everything the page says.
  expect(k({ ...on, picked: 2, refused: true, error: true, active: true, status: 'blocked' })).toBe('picked');
  expect(k({ ...on, refused: true, error: true })).toBe('refused');
  expect(k({ ...on, error: true, connected: false })).toBe('refresh_failed');
  expect(k({ ...on, rows: 0, neverRead: true, connected: false })).toBe('never_read');
  expect(k({ ...on, connected: false, interrupted: true })).toBe('not_connected');
  expect(k({ ...on, interrupted: true, status: 'blocked' })).toBe('interrupted');
  // The exact reason the list is empty.
  expect(k({ ...on, rows: 0, narrowed: true, status: 'blocked', active: true })).toBe('empty_filtered');
  expect(k({ ...on, rows: 0, status: 'blocked' })).toBe('empty_status');
  expect(k({ ...on, rows: 0 })).toBe('empty');
  expect(k({ ...on, rows: 0, status: 'all' })).toBe('empty');
  expect(k({ ...on, active: true, status: 'blocked' })).toBe('job_running');
  for (const st of ['blocked', 'error', 'out_of_date', 'not_on_shein', 'in_review', 'shein_only', 'excluded']) expect(k({ ...on, status: st })).toBe(st);
  for (const st of ['', 'all', 'synced', 'unknown']) expect(k({ ...on, status: st })).toBe('ready');
  // The other tabs: their own list first (not loaded, failed), then the page's errors, then the tab.
  for (const tab of ['rejected', 'sizes', 'jobs']) {
    expect(k({ ...on, tab, tabLoaded: false })).toBe('tab_loading');
    expect(k({ ...on, tab, tabError: true, refused: true })).toBe('tab_error');
    expect(k({ ...on, tab, tabLoaded: true, refused: true })).toBe('refused');
  }
  expect(k({ ...on, tab: 'setup', tabError: true, tabLoaded: true })).toBe('setup_error');
  expect(k({ ...on, tab: 'setup', tabLoaded: false })).toBe('tab_loading');
  expect(k({ ...on, tab: 'setup', tabLoaded: true, active: true })).toBe('setup');
  // Ticks belong to the Shoes tab only.
  expect(k({ ...on, tab: 'sizes', tabLoaded: true, picked: 2, rows: 0 })).toBe('sizes_none');
  expect(k({ ...on, tab: 'sizes', tabLoaded: true, rows: 0, filter: 'custom' })).toBe('sizes_empty');
  expect(k({ ...on, tab: 'sizes', tabLoaded: true, rows: 2, filter: 'needs' })).toBe('sizes_needs');
  expect(k({ ...on, tab: 'sizes', tabLoaded: true, rows: 2, filter: 'all' })).toBe('sizes');
  expect(k({ ...on, tab: 'rejected', tabLoaded: true, rows: 0, narrowed: true })).toBe('rej_empty_filtered');
  expect(k({ ...on, tab: 'rejected', tabLoaded: true, rows: 0, active: true })).toBe('rej_empty');
  expect(k({ ...on, tab: 'rejected', tabLoaded: true, rows: 1, active: true })).toBe('job_running');
  expect(k({ ...on, tab: 'rejected', tabLoaded: true, rows: 1 })).toBe('rejected');
  expect(k({ ...on, tab: 'jobs', tabLoaded: true, rows: 0 })).toBe('jobs_empty');
  expect(k({ ...on, tab: 'jobs', tabLoaded: true, rows: 4, running: true })).toBe('jobs_running');
  expect(k({ ...on, tab: 'jobs', tabLoaded: true, rows: 4 })).toBe('jobs');
  expect(k({ ...on, tab: 'jobs', tabLoaded: true, detail: true, send: true, running: true })).toBe('job_send');
  expect(k({ ...on, tab: 'jobs', tabLoaded: true, detail: true })).toBe('job');
  // Every key the rule can give has a text for BOTH readers.
  for (const key of ['loading', 'load_error', 'picked', 'refused', 'refresh_failed', 'never_read', 'not_connected', 'interrupted', 'empty_filtered', 'empty_status', 'empty',
    'job_running', 'blocked', 'error', 'out_of_date', 'not_on_shein', 'in_review', 'shein_only', 'excluded', 'ready', 'tab_loading', 'tab_error', 'setup_error', 'setup',
    'sizes_none', 'sizes_empty', 'sizes_needs', 'sizes', 'rej_empty_filtered', 'rej_empty', 'rejected', 'jobs_empty', 'jobs_running', 'jobs', 'job_send', 'job']) {
    expect(SHEIN_LISTINGS_HELP_SEND[key], key).toBeTruthy();
    expect(SHEIN_LISTINGS_HELP_VIEW[key], key).toBeTruthy();
  }
  expect(Object.keys(SHEIN_LISTINGS_HELP_VIEW)).toEqual(Object.keys(SHEIN_LISTINGS_HELP_SEND));
});

test('SHEIN listings guide: complete sentences, the engine’s status words, and one text per reader', () => {
  checkTexts(SHEIN_LISTINGS_HELP_SEND, sheinListingsTourSend);
  checkTexts(SHEIN_LISTINGS_HELP_VIEW, sheinListingsTourView);
  const all = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
  const send = all(SHEIN_LISTINGS_HELP_SEND, sheinListingsTourSend);
  const view = all(SHEIN_LISTINGS_HELP_VIEW, sheinListingsTourView);
  // The guide quotes the engine's own status words: a renamed status fails here.
  for (const text of [send, view]) {
    for (const code of STATUS_CODES) expect(text, code).toContain(`“${STATUSES[code].label}”`);
    for (const code of ['blocked', 'error', 'out_of_date', 'not_on_shein', 'in_review', 'shein_only', 'excluded']) expect(text, code).toContain(`The “${STATUSES[code].label}” `);
    for (const w of ['awaiting_confirm', 'expired', 'interrupted', 'stopped']) expect(text, w).toContain(`“${JOB_WORDS[w]}”`);
    expect(text).toContain(`“↻ ${TERMS.refresh}”`);
    expect(text).toContain(`“${TERMS.stopping}”`);
  }
  // The reader who may NOT send is never told to press a button that is greyed out for them…
  for (const w of ['“Turn on…”', '“Turn off”', 'Press “Ask SHEIN', '“Ask SHEIN again (read-only)”', 'You may send', 'records that the shoe may be published again', 'connect SHEIN there', 'Open it, check every line, and send it'])
    expect(view, w).not.toContain(w);
  // …and is told, wherever sending comes up, that it is not theirs.
  for (const key of ['picked', 'blocked', 'out_of_date', 'not_on_shein', 'rejected']) expect(SHEIN_LISTINGS_HELP_VIEW[key].steps.join(' '), key).toContain('You may not send');
  expect(SHEIN_LISTINGS_HELP_VIEW.ready.tip).toContain('You may not send');
  expect(SHEIN_LISTINGS_HELP_VIEW.job_running.steps.join(' ')).toContain('greyed out for you');
  expect(SHEIN_LISTINGS_HELP_VIEW.job_send.steps.join(' ')).toContain('greyed out for you');
  // The reader who may send is told which button changes the live store.
  expect(SHEIN_LISTINGS_HELP_SEND.picked.steps.join(' ')).toContain('changes the live SHEIN store');
  expect(SHEIN_LISTINGS_HELP_SEND.job_send.steps.join(' ')).toContain('changes the live SHEIN store');
  expect(send).not.toContain('greyed out for you');
  // Only the reader whose preview converts photos is told so.
  expect(send).toContain('asks SHEIN to convert the photos');
  expect(view).not.toContain('convert the photos');
  for (const text of [send, view]) expect(text).toContain('cancels it before it starts');
});

/* ------------------------------- the browser passes ------------------------------- */
const gid = (n) => `gid://shopify/Product/${n}`;
const SHOE = (n, o = {}) => ({ shopify_product_id: gid(n), title: `E2E Guide Shoe ${n}`, style: `E2E-GUIDE-${n}`, vendor: 'E2E Guide', shopify_status: 'ACTIVE', status: 'not_on_shein',
  spu: `e2espu${n}`, spu_count: 1, counts: { sizes: 3, on_shein: 1, all: 3, shein_only: 0, by: { not_on_shein: 2, synced: 1 } }, blockers: [], idleBlockers: [], worst: null, shopifyUrl: null, ...o });
const by = (o = {}) => Object.fromEntries(STATUS_CODES.map((c) => [c, { products: 0, anySize: 0, sizes: 0, allSizes: 0, inStock: 0, ...(o[c] || {}) }]));
const SNAP = { id: 9001, kind: 'snapshot', status: 'done', finished_at: '2026-12-28T15:00:00Z', counts: {} };
const SUMMARY = (o = {}) => ({ all: 2, off: 0, byStatus: by({ not_on_shein: { products: 2, anySize: 2, inStock: 4 } }), topBlockers: [], brands: [], rejected: 0, shopify: { active: 2, inactive: 0 },
  lastSnapshot: SNAP, latestSnapshot: SNAP, activeJob: null, hooks: null, autoPrice: { on: false }, ...o });
const LIST = (o = {}) => ({ ok: true, connected: true, configured: true, canWrite: false, isAdmin: false, summary: SUMMARY(o.summary), shopifyCounts: { active: 2, inactive: 0 },
  products: [SHOE(990001), SHOE(990002)], total: 2, page: 1, pages: 1, pageSize: 25, ...o, ...(o.summary ? { summary: SUMMARY(o.summary) } : {}) });

// One handler for the whole SHEIN API. `s` is read on every call, so a test changes an answer by changing `s`.
async function stubShein(page, s) {
  s.posts = [];
  await page.route('**/api/shein/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const q = u.searchParams;
    if (req.method() !== 'GET') { s.posts.push({ path: u.pathname, body: req.postDataJSON?.() || null }); return route.fulfill(s.post ? s.post(u, req) : json({ ok: true })); }
    if (u.pathname.endsWith('/listings')) {
      if (q.has('rejected')) return route.fulfill(s.rejected ? s.rejected() : json({ ok: true, rows: [], total: 0 }));
      if (q.has('modelFix')) return route.fulfill(json({ ok: true, rows: [], candidates: [] }));
      if (q.has('probe')) return route.fulfill(json({ ok: true, probe: null, job: null }));
      if (q.has('product')) return route.fulfill(json({ ok: true, product: SHOE(990001), variants: [], jobItems: [], log: [], checklist: [] }));
      if (q.has('publishSetup')) return route.fulfill(json({ ok: true, products: [], skipped: [] }));
      return route.fulfill(s.list(q));
    }
    if (u.pathname.endsWith('/listing-jobs')) return route.fulfill(s.jobs ? s.jobs(q) : json({ ok: true, jobs: [], active: null }));
    if (u.pathname.endsWith('/listing-maps')) {
      const type = q.get('type') || 'size';
      if (type === 'size') return route.fulfill(s.sizes ? s.sizes() : json({ ok: true, type, maps: [], usage: [], categories: [] }));
      if (type === 'category') return route.fulfill(s.categories ? s.categories() : json({ ok: true, maps: [], usage: [], leaves: null }));
      if (type === 'brand') return route.fulfill(json({ ok: true, maps: [], vendors: [] }));
      return route.fulfill(json({ ok: true, box: null }));
    }
    if (u.pathname.endsWith('/listing-meta')) return route.fulfill(json({ ok: true, gates: null, readAt: null }));
    if (u.pathname.endsWith('/listing-cutover')) return route.fulfill(json({ ok: true, canWrite: false, cutover: null, golive: null, ticks: {} }));
    return route.fulfill(json({ ok: true }));
  });
}

test('PH (may not send): a failed load says so, the "?" follows the tiles, the ticks and the tabs', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const s = { list: () => json({ ok: false, error: 'Server is down.' }, 500) };
  await stubShein(page, s);
  await page.goto('/ph/shein?section=listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('[data-guide="load-failed"]')).toBeVisible();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'load_error');

  s.list = (q) => (q.get('status') === 'blocked' ? json(LIST({ products: [], total: 0 })) : json(LIST()));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.shl-product')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  // The tour explains parts that are on the screen, and "Every situation" holds this reader's texts only.
  await fab.click();
  const tour = page.getByTestId('page-guide-tour');
  await expect(tour).toContainText('Refresh from SHEIN');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.locator('.rcn-help-sheet');
  await expect(sheet).toContainText(SHEIN_LISTINGS_HELP_VIEW.picked.title);
  await sheet.getByRole('button', { name: SHEIN_LISTINGS_HELP_VIEW.picked.title }).click();
  await expect(sheet).toContainText('You may not send');
  await expect(sheet).not.toContainText('You may send');
  await page.keyboard.press('Escape');

  // A tile with no shoe: the exact reason.
  await page.locator('.shl-tiles .shc-tile[data-status="blocked"]').click();
  await expect(page.locator('.shl-page [data-empty]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'empty_status');
  await page.locator('.shl-tiles .shc-tile[data-status="not_on_shein"]').click();
  await expect(fab).toHaveAttribute('data-help', 'not_on_shein');

  // Ticked shoes: the bar is what the person is doing.
  await page.locator('.shl-product').first().locator('input[type="checkbox"]').check();
  await expect(page.locator('.shl-bar')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'picked');
  await fab.click();
  await expect(tour).toContainText('This bar acts on the ticked shoes.');
  await page.keyboard.press('Escape');
  await page.locator('.shl-bar [data-bar="clear"]').click();
  await expect(fab).toHaveAttribute('data-help', 'not_on_shein');

  // Sizes: a failed first read has a way to read again (it used to be a red line with no button).
  s.sizes = () => json({ ok: false, error: 'Sizes are down.' }, 500);
  await page.locator('.shl-tabs [data-tab="sizes"]').click();
  const failed = page.locator('.shl-page [data-guide="tab-failed"]');
  await expect(failed).toContainText('The sizes were not loaded: Sizes are down.');
  await expect(fab).toHaveAttribute('data-help', 'tab_error');
  s.sizes = null;
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'sizes_none');

  // Rejected, then Jobs (under Advanced).
  await page.locator('.shl-tabs [data-tab="rejected"]').click();
  await expect(fab).toHaveAttribute('data-help', 'rej_empty');
  await page.locator('[data-adv-toggle]').click();
  await page.getByRole('tab', { name: 'Jobs' }).click();
  await expect(fab).toHaveAttribute('data-help', 'jobs_empty');
  // Nothing was sent anywhere by walking the tabs.
  expect(s.posts).toEqual([]);
});

test('PH (may not send): "Stop" on a SEND is not offered, since the server refuses it', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const RUN = { id: 9100, kind: 'run', status: 'running', done: 1, total: 4, started_at: '2026-12-28T15:00:00Z', started_by: 'Alex', stop_requested: false };
  const s = { list: () => json(LIST({ summary: { activeJob: RUN } })), jobs: (q) => (q.get('id') ? json({ ok: true, job: RUN, items: [], itemCounts: {} }) : json({ ok: true, jobs: [RUN], active: RUN })) };
  await stubShein(page, s);
  await page.goto('/ph/shein?section=listings');
  const fab = page.getByTestId('page-guide');
  const banner = page.locator('[data-guide="job-banner"]');
  await expect(banner).toContainText('Job #9100');
  await expect(banner.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'job_running');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('“Stop” is greyed out for you');
  await page.keyboard.press('Escape');
  await page.locator('[data-adv-toggle]').click();
  await page.getByRole('tab', { name: /^Jobs/ }).click();
  await expect(page.locator('[data-guide="job-running"]').getByRole('button', { name: 'Stop after this product' })).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'jobs_running');
  // The same button on the send's own page (the preview sheet's view, SheinDryRunSheet.jsx).
  await page.locator('[data-guide="job-running"]').getByRole('button', { name: 'Open →' }).click();
  await expect(page.locator('.shl-dinline [data-act="stop"]')).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'job_send');
  await page.locator('[data-guide="job-back"]').click();
  // A refresh (it only reads) can still be stopped by PH.
  s.list = () => json(LIST({ summary: { activeJob: { ...RUN, kind: 'snapshot' } } }));
  s.jobs = () => json({ ok: true, jobs: [], active: { ...RUN, kind: 'snapshot' } });
  await page.reload();
  await expect(page.locator('[data-guide="job-running"]').getByRole('button', { name: 'Stop after this product' })).toBeEnabled();
  expect(s.posts).toEqual([]);
});

test('Admin (may send): the "?" is this section’s only one, hidden under a drawer and in another section', async ({ page }) => {
  test.slow();
  await loginAs(page, 'admin');
  const s = { list: () => json(LIST({ canWrite: true, isAdmin: true, connected: false })) };
  await stubShein(page, s);
  await page.goto('/shein?section=listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('[data-guide="not-connected"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'not_connected');
  s.list = () => json(LIST({ canWrite: true, isAdmin: true }));
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.locator('.rcn-help-sheet');
  await sheet.getByRole('button', { name: SHEIN_LISTINGS_HELP_SEND.picked.title }).click();
  await expect(sheet).toContainText('You may send');
  await page.keyboard.press('Escape');

  // Setup: its two lists load, then the ordinary text; a failed list says so.
  await page.locator('[data-adv-toggle]').click();
  await page.getByRole('tab', { name: 'Setup' }).click();
  await expect(page.locator('[data-setup="categories"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'setup');
  s.categories = () => json({ ok: false, error: 'Maps are down.' }, 500);
  await page.reload();
  await expect(page.locator('[data-guide="setup-failed"]')).toContainText('Maps are down.');
  // "SHEIN details per product type" used to stay a grey bar for ever when its read failed.
  await expect(page.locator('[data-details-failed]')).toContainText('The SHEIN product types were not loaded: Maps are down.');
  await expect(fab).toHaveAttribute('data-help', 'setup_error');
  s.categories = null;
  await page.locator('[data-details-failed]').getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-details-failed]')).toHaveCount(0);

  // A drawer sits UNDER the "?" button, so the "?" is taken away while one is open.
  await page.locator('.shl-tabs [data-tab="products"]').click();
  await page.locator('.shl-product').first().getByRole('button', { name: 'Details' }).click();
  await expect(page.locator('.shl-drawer')).toBeVisible();
  await expect(fab).toHaveCount(0);
  await page.locator('.shl-drawer').getByRole('button', { name: 'Close' }).first().click();
  await expect(fab).toHaveCount(1);

  // Another section of the SHEIN page: this guide is not drawn there (the section stays mounted, hidden).
  await page.locator('[data-section-tab="live"]').click();
  await expect(page.locator('[data-section="listings"]')).toBeHidden();
  await expect(page.locator('[data-testid="page-guide"][data-help="ready"]')).toHaveCount(0);
  await page.locator('[data-section-tab="listings"]').click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  expect(s.posts).toEqual([]);
});
