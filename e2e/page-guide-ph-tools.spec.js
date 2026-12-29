// The "?" guide on four PH tools - Price Inquiry, Platform Profit, Find Image Listings (the
// build view) and the listing-photos panel of one SKU - and the fixes the scenario QA asked
// for (docs/context/page-guide.md). Pure rules first, then a browser pass on each page.
//
// NO THIRD-PARTY SERVICE IS REACHED: every endpoint these pages call is answered here with
// `page.route` (Alias, StockX, KicksDB, Nike, adidas and the background remover all sit behind
// them), every picture is a data: URI, and a request to an /api/images/* path with no stub
// fails the test.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { PRICE_INQUIRY_HELP, priceInquiryHelpKey, priceInquiryTour } from '../src/lib/help/priceInquiry.js';
import { PLATFORM_PROFIT_HELP, platformProfitHelpKey, platformProfitTour } from '../src/lib/help/platformProfit.js';
import { IMAGE_FINDER_HELP, imageFinderHelpKey, imageFinderTour, BUILD_SLOTS } from '../src/lib/help/imageFinder.js';
import { PH_EDITED_PHOTOS_HELP, phEditedPhotosHelpKey, phEditedPhotosTour, SLOT_LABELS } from '../src/lib/help/phEditedPhotos.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (f) => fs.readFileSync(path.join(ROOT, 'src/screens', f), 'utf8');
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
const allText = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
// A 1×1 PNG: every picture the stubs hand out, so no image host is asked for anything.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG = `data:image/png;base64,${PNG_B64}`;
const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

test('price inquiry guide: the key follows the screen, in priority order', () => {
  expect(priceInquiryHelpKey({})).toBe('start');
  expect(priceInquiryHelpKey({ error: true })).toBe('lookup_error');
  expect(priceInquiryHelpKey({ product: true, sizes: 5, rows: 2, error: true, notConfigured: true })).toBe('not_configured');
  expect(priceInquiryHelpKey({ product: true, sizes: 5, rows: 2, error: true, blank: true })).toBe('price_error');
  expect(priceInquiryHelpKey({ product: true, sizes: 0 })).toBe('no_sizes');
  expect(priceInquiryHelpKey({ product: true, sizes: 5, rows: 0 })).toBe('pick_size');
  expect(priceInquiryHelpKey({ product: true, sizes: 5, rows: 2, blank: true })).toBe('no_price');
  expect(priceInquiryHelpKey({ product: true, sizes: 5, rows: 2 })).toBe('ready');
});

test('platform profit guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, styles: 4, shown: 4 };
  expect(platformProfitHelpKey({})).toBe('loading');
  expect(platformProfitHelpKey({ loadError: true, error: true })).toBe('load_error');
  expect(platformProfitHelpKey({ ...list, error: true, retry: true, capped: true })).toBe('error');
  expect(platformProfitHelpKey({ loaded: true, styles: 0, shown: 0, capped: true })).toBe('empty');
  expect(platformProfitHelpKey({ ...list, shown: 0, retry: true })).toBe('nothing_matches');
  expect(platformProfitHelpKey({ ...list, retry: true, capped: true, priced: 2, loss: true })).toBe('retry');
  expect(platformProfitHelpKey({ ...list, capped: true, priced: 2, loss: true })).toBe('capped');
  expect(platformProfitHelpKey({ ...list, priced: 0, loss: true })).toBe('start');
  expect(platformProfitHelpKey({ ...list, priced: 2, loss: true })).toBe('losing');
  expect(platformProfitHelpKey({ ...list, priced: 2 })).toBe('ready');
});

test('image finder and listing photos guides: the key follows the screen, in priority order', () => {
  const b = { product: true, canBrand: true };
  expect(imageFinderHelpKey({})).toBe('start');
  expect(imageFinderHelpKey({ error: true })).toBe('start');
  // What the page is doing wins over everything else.
  expect(imageFinderHelpKey({ ...b, rendering: true, error: true, preview: true, bad: 1 })).toBe('rendering');
  expect(imageFinderHelpKey({ ...b, saving: true, error: true, preview: true, slides: 3 })).toBe('saving');
  expect(imageFinderHelpKey({ ...b, preview: true, bad: 1, slides: 2, error: true, titleStale: true })).toBe('preview_failed');
  expect(imageFinderHelpKey({ ...b, preview: true, slides: 2, error: true, titleStale: true })).toBe('error');
  expect(imageFinderHelpKey({ ...b, preview: true, slides: 2, titleStale: true, committed: true })).toBe('title_stale');
  expect(imageFinderHelpKey({ ...b, preview: true, slides: 2, committed: true })).toBe('uploaded');
  expect(imageFinderHelpKey({ ...b, preview: true, slides: 2 })).toBe('preview');
  expect(imageFinderHelpKey({ product: true, canBrand: false })).toBe('nothing_chosen');
  expect(imageFinderHelpKey(b)).toBe('build');

  const p = { configured: true };
  expect(phEditedPhotosHelpKey({ configured: false, loading: true })).toBe('not_configured');
  expect(phEditedPhotosHelpKey({ ...p, loading: true, loadFailed: true })).toBe('loading');
  expect(phEditedPhotosHelpKey({ ...p, loadFailed: true, error: true })).toBe('load_error');
  expect(phEditedPhotosHelpKey({ ...p, staged: 2, error: true, searchError: true })).toBe('staged_error');
  expect(phEditedPhotosHelpKey({ ...p, staged: 2, searchError: true, replacing: true, edited: 3 })).toBe('staged');
  expect(phEditedPhotosHelpKey({ ...p, error: true, searchError: true, edited: 3 })).toBe('error');
  expect(phEditedPhotosHelpKey({ ...p, searchError: true, replacing: true, edited: 3 })).toBe('search_error');
  expect(phEditedPhotosHelpKey({ ...p, replacing: true, edited: 3 })).toBe('replacing');
  expect(phEditedPhotosHelpKey({ ...p, edited: 3 })).toBe('ready');
  expect(phEditedPhotosHelpKey(p)).toBe('empty');
});

test('the four guides: complete sentences, real labels, and every paid button is called paid', () => {
  checkTexts(PRICE_INQUIRY_HELP, priceInquiryTour);
  checkTexts(PLATFORM_PROFIT_HELP, platformProfitTour);
  checkTexts(IMAGE_FINDER_HELP, imageFinderTour);
  checkTexts(PH_EDITED_PHOTOS_HELP, phEditedPhotosTour);

  // The guides quote the pages' own labels: a renamed label fails here. The labels are read
  // from the screens' source (they are constants inside the .jsx files).
  const pi = allText(PRICE_INQUIRY_HELP, priceInquiryTour);
  const piSrc = src('PriceInquiry.jsx');
  for (const label of ['Lowest ask', 'Highest offer', 'Last sold', 'Global indicator', 'Final', 'Look up', 'Price all', 'Clear all', 'Consigned', 'With You', 'Pricing basis', 'No size run on file for this SKU.']) {
    expect(piSrc, label).toContain(label);
    expect(pi, label).toContain(`“${label}`);
  }
  const pp = allText(PLATFORM_PROFIT_HELP, platformProfitTour);
  const ppSrc = src('PlatformProfit.jsx');
  const filters = [...ppSrc.matchAll(/^\s+\['(\w+)', '([^']+)'\],$/gm)].map((m) => m[2]);
  expect(filters.length).toBe(6);
  for (const label of [...filters, 'Price again', 'CSV', '↻ Try again', 'On hand', 'No cost yet', 'Priced', 'Best per size', 'Nothing matches.']) {
    expect(ppSrc, label).toContain(label);
    expect(pp, label).toContain(`“${label}`);
  }
  const ifx = allText(IMAGE_FINDER_HELP, imageFinderTour);
  const ifSrc = src('ImageFinder.jsx');
  expect([...ifSrc.matchAll(/\{ angle: '\w+', label: '([^']+)' \}/g)].map((m) => m[1])).toEqual(BUILD_SLOTS);
  for (const label of [...BUILD_SLOTS, 'Load SKU', '← Back to photos', 'Title on the images', 'Upload', 'Skip', 'Also search GOAT/StockX', 'Spec slide', 'Welcome slide',
    'Output size', 'Brand & Fill', 'Re-render preview', 'Cutout', 'Adjust size', 'Upload to server', 'Uploaded ✓', '✓ Uploaded', 'Download all']) {
    expect(ifSrc.replace('<span className="if-back-arrow" aria-hidden="true">←</span> Back to photos', '← Back to photos'), label).toContain(label);
    expect(ifx, label).toContain(`“${label}`);
  }
  const pe = allText(PH_EDITED_PHOTOS_HELP, phEditedPhotosTour);
  const peSrc = src('PhEditedPhotos.jsx');
  expect([...peSrc.matchAll(/\['(?:side|diagonal|outsole|top|rear|extra1|extra2)', '([^']+)'\]/g)].map((m) => m[1])).toEqual(SLOT_LABELS);
  for (const label of [...SLOT_LABELS, 'Download all photos', 'Replace listing images', 'Auto-search Images', 'Cancel', 'Clear', 'Add more', 'Download originals', '↻ Try again']) {
    expect(peSrc, label).toContain(label);
    expect(pe, label).toContain(`“${label}`);
  }
  expect(pe).toContain('“Build from template”');
  expect(ifSrc).toContain('Build from template');

  // PAID CALLS. Every text or tour step that tells the reader to press one of these says so.
  const says = (text, word) => new RegExp(word).test(text);
  for (const [k, h] of Object.entries(IMAGE_FINDER_HELP)) {
    for (const t of [...h.steps, ...(h.tip ? [h.tip] : [])]) {
      if (/Press “Cutout”|press it to try that shoe again|“Also search GOAT\/StockX”|starts with “(Brand & Fill|Re-render preview)”\. /.test(t)) expect(says(t, 'paid'), `${k}: ${t}`).toBeTruthy();
    }
  }
  for (const part of ['more', 'brand', 'errs']) {
    const step = [...imageFinderTour('build'), ...imageFinderTour('preview_failed')].find((x) => x.sel.includes(part === 'more' ? 'if-more' : part === 'brand' ? 'if-actions' : 'if-preview-errs'));
    expect(JSON.stringify(step), part).toContain('paid');
  }
  // …and the two that reuse the cut-out are never called paid.
  expect(JSON.stringify(imageFinderTour('preview').find((x) => x.sel === '.if-commit-actions'))).not.toContain('paid');
  for (const key of ['empty', 'search_error']) expect(JSON.stringify(phEditedPhotosTour(key).find((x) => x.sel === '.if-manage-head'))).toContain('paid');
  // No fee, markup or price is stated as a fact in any of the four.
  for (const text of [pi, pp, ifx, pe]) expect(text).not.toMatch(/\d+(\.\d+)?\s?%|\$\s?\d/);
});

// ─────────────────────────────── Price Inquiry ───────────────────────────────
const SHOE = { name: 'E2E Guide Runner', sku: 'E2E-GUIDE-PI', image: null, colorway: 'Black', gender: 'men', sizes: ['8', '9', '10'], source: 'alias' };
const priceRow = (size) => ({ size, global_indicator: 100, price: 120, lowest_listing: 110, highest_offer: 90, last_sold: 105 });

test('Price Inquiry: the "?" follows the look-up, the sizes and the prices; a basis switch never leaves the other basis on screen', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let lookup = json({ ok: false, error: 'No product found for that SKU.' }, 404);
  await page.route('**/api/sku-search', (route) => route.fulfill(lookup));
  const asked = [];
  let price = (body) => json({ ok: true, configured: true, results: body.sizes.filter((z) => z !== '10').map(priceRow) });
  let hold = null;
  await page.route('**/api/ph/price-inquiry', async (route) => {
    const body = route.request().postDataJSON();
    asked.push(body);
    if (hold) await hold;
    await route.fulfill(price(body));
  });
  await page.goto('/ph/price-inquiry');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');
  await page.getByPlaceholder(/Enter a SKU/).fill('E2E-GUIDE-PI');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.getByTestId('pi-error')).toContainText('No product found');
  await expect(fab).toHaveAttribute('data-help', 'lookup_error');

  lookup = json({ ok: true, product: SHOE });
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pi-sizegrid .pi-chip')).toHaveCount(3);
  await expect(fab).toHaveAttribute('data-help', 'pick_size');
  expect(asked.length).toBe(0);   // finding the shoe asks for no price

  await page.locator('.pi-chip', { hasText: /^9$/ }).click();
  await expect(page.locator('.pi-table tbody tr')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  expect(asked).toEqual([{ sku: 'E2E-GUIDE-PI', sizes: ['9'], consigned: true }]);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One line is one size.');
  await page.keyboard.press('Escape');

  // Alias has nothing for size 10: a line of dashes, and the guide says what a dash is.
  await page.locator('.pi-chip', { hasText: /^10$/ }).click();
  await expect(page.locator('.pi-table tbody tr')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'no_price');

  // While a size is being read the two basis buttons are off (its answer would be the old basis).
  let release;
  hold = new Promise((r) => { release = r; });
  await page.locator('.pi-chip', { hasText: /^8$/ }).click();
  await expect(page.getByRole('button', { name: 'With You' })).toBeDisabled();
  release(); hold = null;
  await expect(page.locator('.pi-table tbody tr')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'With You' })).toBeEnabled();

  // The switch fails: the Consigned prices must not stay under "With You".
  price = () => json({ ok: false, error: 'Could not fetch prices.' }, 500);
  await page.getByRole('button', { name: 'With You' }).click();
  await expect(page.getByTestId('pi-error')).toContainText('Could not fetch prices.');
  await expect(page.locator('.pi-table')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'price_error');
  expect(asked.at(-1).consigned).toBe(false);
});

// ─────────────────────────────── Platform Profit ───────────────────────────────
const stockRow = (sku, size, cost) => ({ sku, size, name: `${sku} shoe`, qty: 2, costed: cost ? 2 : 0, cost, cost_min: cost, cost_max: cost, shelf: null, suppliers: 'E2E Supplier' });
const STOCK = [stockRow('E2E-PP-AAA', '9', 100), stockRow('E2E-PP-AAA', '10', 400), stockRow('E2E-PP-BBB', '9', 80)];

test('Platform Profit: a list that fails says so with a way to read again; a platform that did not answer gets "Price again"', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/ph/platform-profit', (route) => route.fulfill(json({ ok: false, error: 'Could not load the stock list.' }, 500)));
  let aliasDown = true;
  const batches = [];
  await page.route('**/api/payout/batch', (route) => {
    const body = route.request().postDataJSON();
    batches.push(body.skus.map((s) => s.sku));
    const quotes = {};
    for (const s of body.skus) {
      quotes[s.sku] = {
        alias: aliasDown && s.sku === 'E2E-PP-AAA'
          ? { configured: true, results: [], error: 'Alias lookup failed for this style.' }
          : { configured: true, results: s.sizes.map((z) => ({ size: z, alias_price: 200, alias_basis: 'consigned' })) },
        stockx: { configured: true, results: s.sizes.map((z) => ({ size: z, lowest_ask: 190 })) },
      };
    }
    return route.fulfill(json({ ok: true, quotes, consigned: true }));
  });
  await page.goto('/ph/platform-profit');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('pp-load-failed')).toContainText('The stock list was not loaded.');
  await expect(page.getByTestId('pp-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');

  // Nothing on hand: the page says that, not "Nothing matches."
  await page.unroute('**/api/ph/platform-profit');
  await page.route('**/api/ph/platform-profit', (route) => route.fulfill(json({ ok: true, rows: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('pp-empty')).toHaveText('No pair on hand is in this report right now.');
  await expect(fab).toHaveAttribute('data-help', 'empty');

  await page.unroute('**/api/ph/platform-profit');
  await page.route('**/api/ph/platform-profit', (route) => route.fulfill(json({ ok: true, rows: STOCK })));
  await page.reload();
  await expect(page.locator('.pp-style')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'start');
  expect(batches.length).toBe(0);   // loading the stock asks no market price

  await page.getByRole('button', { name: /^Price next 2 styles$/ }).click();
  await expect(page.getByTestId('pp-notice')).toContainText('Alias didn’t answer for 1 style.');
  const aaa = page.locator('.pp-style', { hasText: 'E2E-PP-AAA' });
  await expect(aaa.getByTestId('pp-again')).toBeVisible();
  await expect(page.locator('.pp-style', { hasText: 'E2E-PP-BBB' }).getByTestId('pp-again')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'retry');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This button asks both platforms again for this style.');
  await page.keyboard.press('Escape');

  aliasDown = false;
  await aaa.getByTestId('pp-again').click();
  await expect(aaa.getByTestId('pp-again')).toHaveCount(0);
  await expect(page.getByTestId('pp-notice')).toHaveCount(0);
  expect(batches).toEqual([['E2E-PP-AAA', 'E2E-PP-BBB'], ['E2E-PP-AAA']]);
  // Size 10 cost 400 against a 200 ask: it loses money on its better platform.
  await expect(fab).toHaveAttribute('data-help', 'losing');
  await page.getByRole('button', { name: 'Not priced yet' }).click();
  await expect(page.getByTestId('pp-empty')).toHaveText('Nothing matches.');
  await expect(fab).toHaveAttribute('data-help', 'nothing_matches');

  // The server sends 20,000 lines at most. The page got exactly that many: it says the list
  // may be cut (never that more exist), and the "?" says the same.
  await page.unroute('**/api/ph/platform-profit');
  await page.route('**/api/ph/platform-profit', (route) => route.fulfill(json({ ok: true,
    rows: Array.from({ length: 20000 }, (_, i) => stockRow(`E2E-PP-${String(Math.floor(i / 20)).padStart(4, '0')}`, String(i % 20 + 1), 50)) })));
  await page.goto('/ph/platform-profit');
  await expect(page.getByTestId('pp-capped')).toContainText('up to 20,000 shoe-and-size lines');
  await expect(page.getByTestId('pp-cut')).toContainText('first 200 of 1000');
  await expect(fab).toHaveAttribute('data-help', 'capped');
});

// ─────────────────────────────── Find Image Listings ───────────────────────────────
const NIKE = { source: 'nike', sourceLabel: 'Nike (official)', title: 'E2E Nike Shoe', sku: 'E2E-IF-001', brand: 'Nike', hero: PNG,
  images: [PNG, GIF], labels: ['Side', 'Top'], suggestions: [{ angle: 'side', url: PNG }] };

// Every endpoint the page and its panel can call. `calls` counts them, so the test can say
// which button spent what.
async function stubImages(page, state) {
  const calls = { search: [], brand: [], cutout: 0, remove: 0, attach: 0, sign: 0 };
  await page.route('**/api/images/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/images/search') { calls.search.push(url.search); return route.fulfill(state.search()); }
    if (url.pathname === '/api/images/brand') { const body = route.request().postDataJSON(); calls.brand.push(body); return route.fulfill(state.brand(body)); }
    if (url.pathname === '/api/images/cutout') { calls.cutout += 1; return route.fulfill(json({ ok: false, error: 'not in this test' }, 500)); }
    throw new Error(`No stub for ${url.pathname}: this test must not reach a third-party service.`);
  });
  await page.route('**/api/photos/list*', (route) => route.fulfill(state.photos()));
  await page.route('**/api/photos/remove', (route) => { calls.remove += 1; return route.fulfill(json({ ok: true })); });
  await page.route('**/api/photos/attach', (route) => { calls.attach += 1; return route.fulfill(json({ ok: true })); });
  await page.route('**/api/photos/sign', (route) => { calls.sign += 1; return route.fulfill(json({ ok: false, error: 'not in this test' }, 500)); });
  await page.route('**/api/photos/download*', (route) => route.fulfill(json({ ok: false, error: 'not in this test' }, 500)));
  return calls;
}
// One slide per request, as the page sends them.
const brandOk = (body) => {
  const slot = body.includeSpec ? 'spec' : body.includeWelcome ? 'welcome' : body.picks[0].angle;
  if (body.mode === 'commit') return json({ ok: true, mode: 'commit', saved: 1, results: [{ slot, ok: true, url: PNG }] });
  return json({ ok: true, mode: 'preview', saved: 1, results: [{ slot, ok: true, preview: PNG, ...(body.picks.length ? { cutoutUrl: PNG, bbox: { x: 0, y: 0, w: 1, h: 1 } } : {}) }] });
};

test('Find Image Listings: the build view - nothing is cut out or saved before its button, a preview is not thrown away unasked, a part-failed upload can be sent again', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const state = {
    photos: () => json({ ok: true, configured: true, photos: [] }),
    search: () => json({ ok: true, configured: true, product: NIKE, sources: [NIKE], more: true }),
    brand: brandOk,
  };
  const calls = await stubImages(page, state);
  await page.goto('/ph/image-finder');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'start');
  await page.getByPlaceholder(/Enter a SKU/).fill('E2E-IF-001');
  await page.getByRole('button', { name: /Load SKU/ }).click();
  // The SKU's photos: the panel's own guide, and still exactly one "?".
  await expect(page.locator('.pe-dropzone')).toBeVisible();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'empty');
  expect(calls.search.length).toBe(0);   // loading a SKU searches nothing

  await page.getByRole('button', { name: /Build from template/ }).click();
  await expect(page.locator('.if-slots')).toBeVisible();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'build');
  expect(calls.search).toEqual(['?sku=E2E-IF-001']);   // the ordinary search does not ask for the paid catalogue
  // A full Nike gallery is not "only a hero image".
  await expect(page.locator('.if-fallback-note')).toHaveCount(0);
  await expect(page.locator('[data-guide="if-more"]')).toBeVisible();
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One slot is one angle of the shoe.');
  await page.keyboard.press('Escape');
  expect(calls.brand.length).toBe(0);

  // Brand & Fill (3) = the one shoe + spec + welcome: three preview requests, nothing saved.
  await page.getByRole('button', { name: 'Brand & Fill (3)' }).click();
  await expect(page.locator('.if-preview-item')).toHaveCount(3);
  await expect(fab).toHaveAttribute('data-help', 'preview');
  expect(calls.brand.map((b) => b.mode)).toEqual(['preview', 'preview', 'preview']);
  expect(calls.brand.filter((b) => b.picks.length).length).toBe(1);   // one shoe, one cut-out

  // The shoe is moved in the size editor (same cut-out: a precut request), then a new cut-out
  // FAILS: the slide stays as it was, and so does its placement - Upload must send what is shown.
  await page.locator('.if-preview-item', { hasText: 'Lateral' }).getByRole('button', { name: 'Adjust size' }).click();
  await page.getByRole('button', { name: 'Save placement' }).click();
  await expect(page.locator('.if-preview-label', { hasText: 'Lateral · adjusted' })).toBeVisible();
  expect(calls.brand.at(-1).picks[0].precut).toBe(true);
  state.brand = () => json({ ok: false, mode: 'preview', saved: 0, results: [{ slot: 'side', ok: false, throttled: true, error: 'Background remover is rate-limited (Replicate < $5 credit). Wait a moment and re-run this shoe.' }] });
  await page.locator('.if-preview-item', { hasText: 'Lateral' }).getByRole('button', { name: 'Cutout' }).click();
  await expect(page.getByTestId('if-error')).toContainText('Background remover is rate-limited');
  await expect(page.locator('.if-preview-label', { hasText: 'Lateral · adjusted' })).toBeVisible();
  await expect(page.locator('.if-preview-item')).toHaveCount(3);
  state.brand = brandOk;

  // A change that would clear the preview asks first. "No" keeps it.
  const asked = [];
  let answer = 'dismiss';
  page.on('dialog', (d) => { asked.push(d.message()); return answer === 'accept' ? d.accept() : d.dismiss(); });
  await page.locator('.if-strip .if-frame').nth(1).click();
  await page.locator('.if-back').click();
  await page.locator('.if-check input').first().click();
  expect(asked.length).toBe(3);
  expect(asked[0]).toContain('not uploaded yet');
  await expect(page.locator('.if-preview-item')).toHaveCount(3);
  await expect(page.locator('.if-check input').first()).toBeChecked();

  // The upload saves two slides and fails one: no "Uploaded ✓", and the button can be pressed again.
  state.brand = (body) => (body.mode === 'commit' && body.includeSpec
    ? json({ ok: false, mode: 'commit', saved: 0, results: [{ slot: 'spec', ok: false, error: 'Could not build the spec slide.' }] })
    : brandOk(body));
  const upload = page.getByRole('button', { name: /Upload to server \(3\)/ });
  await upload.click();
  await expect(page.getByTestId('if-error')).toContainText('1 slide failed to upload (Spec)');
  await expect(page.locator('.if-committed')).toHaveCount(0);
  await expect(upload).toBeEnabled();
  await expect(fab).toHaveAttribute('data-help', 'error');
  state.brand = brandOk;
  await upload.click();
  await expect(page.locator('.if-committed')).toHaveText('✓ Uploaded');
  await expect(fab).toHaveAttribute('data-help', 'uploaded');
  // The uploads reused the staged cut-out: no new cut-out, and the cut-out endpoint was never used.
  expect(calls.brand.filter((b) => b.mode === 'commit' && b.picks.length).every((b) => b.picks[0].precut === true)).toBeTruthy();
  expect(calls.brand.filter((b) => b.mode === 'commit' && b.picks.length).every((b) => b.picks[0].transform && b.picks[0].transform.dw > 0)).toBeTruthy();
  expect(calls.cutout).toBe(0);
  expect(calls.search.length).toBe(1);   // "Also search GOAT/StockX" was never pressed

  // An uploaded preview is saved: going back asks nothing.
  await page.locator('.if-back').click();
  expect(asked.length).toBe(3);
  await expect(page.locator('.pe-dropzone')).toBeVisible();
  await expect(fab).toHaveCount(1);
});

test('Listing photos of a SKU: a failed load is not an empty set, a photo is not removed unasked, staged photos are not cleared unasked', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const state = {
    photos: () => json({ ok: false, error: 'Could not load photos.' }, 500),
    search: () => json({ ok: true, configured: true, product: null, sources: [], more: false }),
    brand: brandOk,
  };
  const calls = await stubImages(page, state);
  await page.goto('/ph/image-finder?sku=E2E-IF-002');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('pe-load-failed')).toContainText('The photos of E2E-IF-002 were not loaded.');
  await expect(page.locator('.pe-grid')).toHaveCount(0);
  await expect(page.locator('.pe-dropzone')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');

  state.photos = () => json({ ok: true, configured: true, photos: [
    { angle: 'side', url: PNG, source: 'ph_edited' }, { angle: 'top', url: PNG, source: 'warehouse' }] });
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.pe-slot.filled')).toHaveCount(1);
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One slot is one edited photo of this SKU.');
  await page.keyboard.press('Escape');

  // "×" on a saved photo asks first. "No" removes nothing.
  const asked = [];
  let answer = 'dismiss';
  page.on('dialog', (d) => { asked.push(d.message()); return answer === 'accept' ? d.accept() : d.dismiss(); });
  await page.locator('.pe-slot.filled .pe-slot-x').click();
  expect(asked[0]).toContain('Remove the edited Side photo of E2E-IF-002?');
  expect(calls.remove).toBe(0);
  await expect(page.locator('.pe-slot.filled')).toHaveCount(1);

  // The replace box, then two staged photos.
  await page.getByRole('button', { name: /Replace listing images/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'replacing');
  const file = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(PNG_B64, 'base64') });
  await page.locator('.pe-bulk > input[type="file"]').setInputFiles([file('a.png'), file('b.png')]);
  await expect(page.locator('.pe-stage-card')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'staged');
  expect(calls.sign).toBe(0);   // staging saves nothing

  // Loading another SKU, and opening the build view, ask first. "No" keeps the staged photos.
  await page.getByPlaceholder(/Enter a SKU/).fill('E2E-IF-003');
  await page.getByRole('button', { name: /Load SKU/ }).click();
  await page.getByRole('button', { name: /Build from template/ }).click();
  expect(asked.length).toBe(3);
  expect(asked[1]).toContain('2 staged photos are not uploaded yet');
  await expect(page.locator('.pe-stage-card')).toHaveCount(2);
  expect(calls.search.length).toBe(0);

  // "Yes": the search runs, finds nothing, and the red message at the top has its own text.
  answer = 'accept';
  await page.getByRole('button', { name: /Build from template/ }).click();
  await expect(page.getByTestId('if-error')).toHaveText('No match found for that SKU.');
  expect(calls.search).toEqual(['?sku=E2E-IF-002']);
  expect(calls.cutout + calls.brand.length + calls.attach).toBe(0);
});
