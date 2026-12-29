// The "?" guide (shared PageGuide) on PH New Inventory: the text is picked from what the
// screen shows (pure rules, src/lib/help/newInventory.js). Every key the screen can produce
// must have a text and a walkthrough, and every line must be a complete sentence.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { NEW_INV_HELP, NEW_INV_VIEW_HELP, NEW_INV_EDIT_HELP, newInvHelpFor, newInvHelpKey, newInvTour } from '../src/lib/help/newInventory.js';
import { INVENTORY_HELP, inventoryHelpKey, inventoryTour } from '../src/lib/help/inventory.js';
import { RECEIVING_HELP, receivingHelpKey, receivingTour } from '../src/lib/help/receiving.js';

const base = { total: 10, tabs: ['pending'], inTabs: 6, afterFilters: 6, shown: 6, canEdit: true };

test('new inventory guide: the situation on screen decides the text', () => {
  expect(newInvHelpKey(base)).toBe('ready');
  expect(newInvHelpKey({ ...base, loading: true, shown: 0, total: 0 })).toBe('loading');
  expect(newInvHelpKey({ ...base, error: true })).toBe('error');
  // what the person is doing wins: an open edit, even with an error or the red box on screen
  expect(newInvHelpKey({ ...base, editing: true, error: true, pulled: 2, narrowed: true })).toBe('editing');
  // an empty list says exactly why
  expect(newInvHelpKey({ ...base, total: 0, inTabs: 0, afterFilters: 0, shown: 0 })).toBe('empty_range');
  expect(newInvHelpKey({ ...base, tabs: [], inTabs: 0, afterFilters: 0, shown: 0 })).toBe('no_tab');
  expect(newInvHelpKey({ ...base, inTabs: 0, afterFilters: 0, shown: 0 })).toBe('empty_tab');
  expect(newInvHelpKey({ ...base, narrowed: true, afterFilters: 0, shown: 0 })).toBe('empty_filters');
  expect(newInvHelpKey({ ...base, q: 'kobe', shown: 0 })).toBe('empty_search');
  expect(newInvHelpKey({ ...base, narrowed: true, q: 'kobe', shown: 0 })).toBe('empty_search'); // the filters left lines; the words did not
  // the red box outranks the ordinary states, and still shows on an empty day
  expect(newInvHelpKey({ ...base, pulled: 1, narrowed: true })).toBe('pulled');
  expect(newInvHelpKey({ ...base, total: 0, inTabs: 0, afterFilters: 0, shown: 0, pulled: 1 })).toBe('pulled');
  expect(newInvHelpKey({ ...base, cut: true })).toBe('cut');
  expect(newInvHelpKey({ ...base, narrowed: true })).toBe('filtered');
  expect(newInvHelpKey({ ...base, canEdit: false })).toBe('view_only');
  for (const [tab, key] of [['waitlist', 'waitlist_tab'], ['rescale', 'rescale_tab'], ['done', 'done_tab'], ['in_progress', 'in_progress_tab']]) expect(newInvHelpKey({ ...base, tabs: [tab] })).toBe(key);
  expect(newInvHelpKey({ ...base, tabs: ['pending', 'done'] })).toBe('ready');
  // every key the rule can return has a text
  for (const k of ['loading', 'error', 'editing', 'empty_range', 'no_tab', 'empty_tab', 'empty_filters', 'empty_search', 'pulled', 'cut', 'filtered', 'view_only', 'waitlist_tab', 'rescale_tab', 'done_tab', 'in_progress_tab', 'ready']) expect(NEW_INV_HELP[k], k).toBeTruthy();
});

test('new inventory guide: every text is complete, every step names what it lights up', () => {
  const sentence = (t) => /[.?!”]$/.test(t);
  for (const [k, h] of Object.entries(NEW_INV_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    for (const st of newInvTour(k)) {
      expect(typeof st.sel === 'string' && st.sel.length > 0, `${k}: selector`).toBeTruthy();
      expect(st.hl && st.title && st.points.length > 0, `${k}: ${st.sel}`).toBeTruthy();
      for (const t of [st.title, ...st.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
  // an open edit keeps the tour on the edit; the ordinary states walk the rest of the page
  expect(newInvTour('editing').map((s) => s.hl)).toEqual(['The line you are editing', 'The sizes', 'Submit and Cancel']);
  expect(newInvTour('ready').map((s) => s.hl)).toContain('Still missing');
  expect(newInvTour('nope')).toEqual(newInvTour('ready'));
  // the red box on screen: its step first, then what the list under it shows (a filter that is on)
  expect(newInvTour('pulled', 'filtered').map((st) => st.hl).slice(0, 2)).toEqual(['Take these off the platforms', 'The filters that are on']);
  expect(newInvTour('pulled', 'editing')).toEqual(newInvTour('pulled'));
  // no part of the page is explained twice in one tour
  for (const k of Object.keys(NEW_INV_HELP)) for (const u of ['', ...Object.keys(NEW_INV_HELP)]) { const sels = newInvTour(k, u).map((s) => s.sel); expect(new Set(sels).size, `${k}/${u}`).toBe(sels.length); }
});

// "Every situation" lists every key of the object at the mount, so each reader gets their own.
test('new inventory guide: a reader who cannot edit gets an object with no text about the edit buttons', () => {
  const sentence = (t) => /[.?!”]$/.test(t);
  expect(newInvHelpFor(true)).toBe(NEW_INV_EDIT_HELP);
  expect(newInvHelpFor(false)).toBe(NEW_INV_VIEW_HELP);
  // The editor keeps every existing key but the "you cannot edit" one, with the same texts.
  expect(Object.keys(NEW_INV_EDIT_HELP)).toEqual(Object.keys(NEW_INV_HELP).filter((k) => k !== 'view_only'));
  for (const k of Object.keys(NEW_INV_EDIT_HELP)) expect(NEW_INV_EDIT_HELP[k]).toBe(NEW_INV_HELP[k]);
  expect(newInvTour('ready', '', false)).toEqual(newInvTour('ready'));
  // Every key the rule can return for a reader is in the reader's object - and no other key.
  const states = [{}, { loading: true }, { error: true }, { editing: false, total: 0 }, { total: 0, pulled: 1 }, { total: 5, tabs: [] }, { total: 5, tabs: ['pending'], inTabs: 0 },
    { total: 5, tabs: ['pending'], inTabs: 3, narrowed: true, afterFilters: 0 }, { total: 5, tabs: ['pending'], inTabs: 3, afterFilters: 3, q: 'kobe' },
    ...['pending', 'waitlist', 'rescale', 'done', 'in_progress'].flatMap((tab) => [{}, { pulled: 2 }, { cut: true }, { narrowed: true }].map((o) => ({ total: 5, tabs: [tab], inTabs: 3, afterFilters: 3, shown: 3, ...o })))];
  const reached = new Set(states.map((st) => newInvHelpKey({ ...st, canEdit: false })));
  for (const k of reached) expect(NEW_INV_VIEW_HELP[k], k).toBeTruthy();
  expect([...reached].sort()).toEqual(Object.keys(NEW_INV_VIEW_HELP).sort());
  // None of its texts, and no step of its tours, names a button the reader does not have.
  const all = JSON.stringify(NEW_INV_VIEW_HELP) + Object.keys(NEW_INV_VIEW_HELP).flatMap((k) => ['', ...Object.keys(NEW_INV_VIEW_HELP)].map((u) => JSON.stringify(newInvTour(k, u, true)))).join('');
  for (const word of ['Edit', 'Submit', 'Cancel', 'Rescale…', 'Waitlist…', 'Release', 'Remove', 'Delisted', 'Rescale done', 'GOAT only pairs are']) expect(all, word).not.toContain(word);
  for (const [k, h] of Object.entries(NEW_INV_VIEW_HELP)) {
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    for (const u of ['', ...Object.keys(NEW_INV_VIEW_HELP)]) {
      const steps = newInvTour(k, u, true);
      expect(new Set(steps.map((x) => x.sel)).size, `${k}/${u}`).toBe(steps.length);
      for (const x of steps) for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
  expect(newInvTour('editing', '', true)).toEqual(newInvTour('view_only', '', true));   // not a reader's key
  expect(newInvTour('pulled', 'filtered', true).map((st) => st.hl).slice(0, 2)).toEqual(['Take these off the platforms', 'The filters that are on']);
});

test('the "?" on New Inventory follows the screen: ready → filtered → no line → back', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/new-inventory?st=pending,in_progress,done');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toBeVisible();
  await expect(fab).not.toHaveAttribute('data-help', 'loading');
  const first = await fab.getAttribute('data-help');
  test.skip(!['ready', 'pulled'].includes(first), `the local data opens on "${first}"`);

  // The tour lights a part of the page and names it.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await expect(page.getByTestId('page-guide-hl')).toContainText('Highlighted:');
  // While the guide is open, keys do not reach the page under it (it is dimmed and cannot be seen).
  await page.locator('.ph-search-input').focus();
  await page.keyboard.type('abc');
  await expect(page.locator('.ph-search-input')).toHaveValue('');
  await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('2 of');
  // "Every situation" lists them all.
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('dialog', { name: 'Every situation' })).toContainText(NEW_INV_HELP.editing.title);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);

  // No status picked: the guide says so.
  await page.goto('/ph/new-inventory?st=');
  for (const b of await page.locator('.ph-status-filter:not(.ph-miss-filter) .seg-btn.on').all()) await b.click();
  await expect(fab).toHaveAttribute('data-help', 'no_tab');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('Every status is switched off.');
  await page.getByTestId('page-guide-close').click();

  // A search that matches nothing.
  await page.goto('/ph/new-inventory?st=pending,in_progress,done&q=zzz-no-such-shoe-zzz');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
});

// ---- Inventory ----------------------------------------------------------------------------
const inv = { mode: 'list', canEdit: true, hasData: true, count: 12 };

test('inventory guide: the situation on screen decides the text', () => {
  expect(inventoryHelpKey(inv)).toBe('ready');
  expect(inventoryHelpKey({ ...inv, hasData: false })).toBe('loading');
  expect(inventoryHelpKey({ ...inv, error: true })).toBe('error');
  expect(inventoryHelpKey({ ...inv, camera: true, rapid: true })).toBe('camera');
  expect(inventoryHelpKey({ ...inv, rapid: true, ticked: 2 })).toBe('rapid');
  expect(inventoryHelpKey({ ...inv, staged: true, ticked: 2 })).toBe('staged');   // an unsaved choice wins over ticks
  expect(inventoryHelpKey({ ...inv, ticked: 2, capped: true })).toBe('selection');
  expect(inventoryHelpKey({ ...inv, count: 0 })).toBe('empty');
  expect(inventoryHelpKey({ ...inv, capped: true })).toBe('capped');
  expect(inventoryHelpKey({ ...inv, openLines: 1 })).toBe('open_line');
  expect(inventoryHelpKey({ ...inv, canEdit: false, openLines: 1 })).toBe('view_only');
  // one pair open
  const d = { mode: 'detail', canEdit: true, hasDetail: true, status: 'in_stock' };
  expect(inventoryHelpKey(d)).toBe('detail');
  expect(inventoryHelpKey({ ...d, hasDetail: false })).toBe('detail_loading');
  expect(inventoryHelpKey({ ...d, hasDetail: false, error: true })).toBe('detail_missing');
  expect(inventoryHelpKey({ ...d, stagedDetail: true, error: true })).toBe('detail_staged');
  expect(inventoryHelpKey({ ...d, status: 'shipped' })).toBe('detail_closed');
  expect(inventoryHelpKey({ ...d, canEdit: false })).toBe('detail_view_only');
  // a scanned 1ID that opens no pair: the sticker's own state
  const st = (o) => inventoryHelpKey({ mode: 'detail', canEdit: true, sticker: o });
  expect(st({ loading: true })).toBe('detail_loading');
  expect(st({ error: true })).toBe('error');
  expect(st({ state: 'available' })).toBe('sticker_free');
  expect(st({ state: 'assigned', item: true })).toBe('sticker_used');
  expect(st({ state: 'assigned', item: false })).toBe('sticker_gone');
  expect(st({ state: 'void' })).toBe('sticker_void');
  expect(st({ state: 'unknown' })).toBe('sticker_unknown');
});

test('inventory guide: every text is complete, every step names what it lights up', () => {
  const sentence = (t) => /[.?!”]$/.test(t);
  for (const [k, h] of Object.entries(INVENTORY_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = inventoryTour(k);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
  expect(inventoryTour('detail').map((x) => x.hl)).toEqual(['The pair', 'Set status / tag', 'Remove, or Not sellable']); // a pair open: no list steps
  expect(inventoryTour('ready')[0].hl).toBe('The search box');
});

test('the "?" on Inventory follows the screen: list → ticked → Rapid scan → an unknown sticker', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/inventory?period=all');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toBeVisible();
  await expect(page.locator('.inv-trow, .inv-empty').first()).toBeVisible();
  const first = await fab.getAttribute('data-help');
  test.skip(!['ready', 'capped'].includes(first), `the local data opens on "${first}"`);

  await fab.click();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  // A scan gun types into the page: with the guide open the scan is not taken, and the page says so.
  await page.keyboard.type('SBM-R-000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.locator('.notice').filter({ hasText: 'that scan was not taken' })).toBeVisible();
  await expect(page.locator('[data-guide="inv-search"] input')).toHaveValue('');

  await page.locator('.inv-trow input[type="checkbox"]').first().check();
  await expect(fab).toHaveAttribute('data-help', 'selection');
  await page.locator('.inv-trow input[type="checkbox"]').first().uncheck();

  await page.getByRole('button', { name: /Rapid scan/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'rapid');
  await page.getByRole('button', { name: /Rapid scan/ }).click();

  // A 1ID that is ours in shape but was never printed: the sticker card, and its own text.
  await page.goto('/inventory?vin=SBM-R-999999');
  await expect(page.locator('.sticker-result')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', /sticker_(unknown|free|void|gone|used)/);
});

// ---- Receiving (also In-Store Buying and Rescale Stock: one component) ------------------------
test('receiving guide: the situation on screen decides the text', () => {
  const k = (o) => receivingHelpKey({ tab: 'intake', step: 1, withBox: true, ...o });
  expect(k({ tab: 'recent', step: 3 })).toBe('recent');
  // step 1, in priority order
  expect(k({})).toBe('shipment_start');
  expect(k({ instore: true })).toBe('instore_trip');
  expect(k({ rescale: true })).toBe('rescale_details');
  expect(k({ boxMode: true })).toBe('box_add');
  expect(k({ boxMode: true, boxTarget: true })).toBe('box_continue');
  expect(k({ multiBox: true })).toBe('multibox_new');
  expect(k({ multiBox: true, po: true })).toBe('po_linked');
  expect(k({ multiBox: true, po: true, received: 1, slots: 3, activeBatch: true })).toBe('multibox_some');
  expect(k({ multiBox: true, received: 3, slots: 3, activeBatch: true })).toBe('multibox_all_received');
  expect(k({ dupTracking: true })).toBe('dup_tracking');
  expect(k({ multiBox: true, slotWarning: true, received: 1 })).toBe('box_slot_warning');
  expect(k({ poSuggest: true, dupTracking: true })).toBe('po_suggested');
  expect(k({ dupWaiting: true, dupTracking: true })).toBe('dup_waiting_box');
  expect(k({ boxMode: true, numberTaken: true })).toBe('box_number_taken');
  expect(k({ finished: true, numberTaken: true })).toBe('batch_finished');
  // step 2: something to fix wins over the ordinary list
  const s2 = (o) => k({ step: 2, ...o });
  expect(s2({})).toBe('items_empty');
  expect(s2({ items: 2 })).toBe('items_ready');
  expect(s2({ items: 2, withBox: false })).toBe('items_no_box_mode');
  expect(s2({ items: 2, preSell: true, withBox: false })).toBe('items_presell');
  expect(s2({ boxHasPairs: true, preSell: true })).toBe('box_has_pairs');
  expect(s2({ poNoList: true })).toBe('po_no_list');
  expect(s2({ sheet: true, counted: 0, expected: 6 })).toBe('po_sheet_empty');
  expect(s2({ sheet: true, counted: 2, expected: 6 })).toBe('po_sheet_counting');
  expect(s2({ sheet: true, counted: 6, expected: 6 })).toBe('po_sheet_done');
  expect(s2({ sheet: true, boxesOrder: true, counted: 0, expected: 6 })).toBe('box_order_counting');
  expect(s2({ sheet: true, optional: true })).toBe('presell_optional_sticker');
  expect(s2({ awaiting: true, optional: true })).toBe('sticker_waiting');
  expect(s2({ needsSize: true, awaiting: true })).toBe('line_needs_size');
  expect(s2({ notFound: true, needsSize: true })).toBe('line_not_found');
  expect(s2({ pickStyle: true, notFound: true })).toBe('line_pick_style');
  expect(s2({ codeCheck: true, pickStyle: true })).toBe('line_code_check');
  expect(s2({ rawOffer: true, codeCheck: true })).toBe('sticker_mode_off');
  expect(s2({ missed: 1, rawOffer: true })).toBe('missed_stickers');
  // step 2, Rescale
  const r2 = (o) => k({ step: 2, rescale: true, ...o });
  expect(r2({})).toBe('rescale_start');
  expect(r2({ rescanned: 3 })).toBe('rescale_list');
  expect(r2({ rescanned: 3, rowProblem: true })).toBe('rescale_row_problem');
  expect(r2({ refused: true, rowProblem: true })).toBe('rescale_refused');
  expect(r2({ mismatch: true, refused: true })).toBe('rescale_mismatch');
  expect(r2({ wornVin: true, mismatch: true })).toBe('rescale_unknown_vin');
  expect(r2({ heldBox: true, wornVin: true })).toBe('rescale_box_held');
  // steps 3 and 4
  expect(k({ step: 3 })).toBe('review');
  expect(k({ step: 3, preSell: true })).toBe('review_presell');
  expect(k({ step: 3, offLabel: true, preSell: true })).toBe('review_box_off_label');
  expect(k({ step: 3, unresolved: 1, offLabel: true })).toBe('review_blocked');
  expect(k({ step: 4 })).toBe('issues_ready');
  expect(k({ step: 4, boxIssue: true })).toBe('issues_box_swap');
  expect(k({ step: 4, pairsMissing: true, boxIssue: true })).toBe('issues_pick_pair');
  expect(k({ step: 4, claimLeft: true, pairsMissing: true })).toBe('issues_claim_photos');
  expect(k({ step: 4, pairsGone: true, claimLeft: true })).toBe('issues_gone_pair');
});

test('receiving guide: every text is complete, every step names what it lights up', () => {
  const sentence = (t) => /[.?!”]$/.test(t);
  for (const [key, h] of Object.entries(RECEIVING_HELP)) {
    expect(['ok', 'warn', 'stop'], key).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, key).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${key}: ${t}`).toBeTruthy();
    const steps = receivingTour(key);
    expect(steps.length, key).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, key).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${key}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${key}: ${t}`).toBeTruthy();
    }
  }
  expect(receivingTour('nope')).toEqual(receivingTour('shipment_start'));
  expect(receivingTour('missed_stickers')[0].hl).toBe('Stickers that were NOT put on');
});

test('the "?" on Receiving follows the screen: shipment details → Recent → back', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'shipment_start');
  await fab.click();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Receiving · 1 of');
  await page.getByTestId('page-guide-close').click();
  await page.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'recent');
  await page.locator('.auth-tabs .tab').first().click();
  await expect(fab).toHaveAttribute('data-help', 'shipment_start');
});
