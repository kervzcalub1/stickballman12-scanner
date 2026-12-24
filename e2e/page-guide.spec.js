// The "?" guide (shared PageGuide) on PH New Inventory: the text is picked from what the
// screen shows (pure rules, src/lib/help/newInventory.js). Every key the screen can produce
// must have a text and a walkthrough, and every line must be a complete sentence.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { NEW_INV_HELP, newInvHelpKey, newInvTour } from '../src/lib/help/newInventory.js';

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
