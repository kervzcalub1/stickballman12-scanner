// The "?" guide on PO Reconciliation (the list + one open order) (docs/context/page-guide.md),
// and the fixes the scenario QA asked for. Pure rules first, then a browser pass on each view.
// The browser tests answer the page's calls themselves, so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { RECONCILIATION_HELP, reconciliationHelpKey, reconciliationTour } from '../src/lib/help/reconciliation.js';
import { reconcileChipOf } from '../src/lib/postatus.js';

const sentence = (t) => /[.?!”]$/.test(t);
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const allText = JSON.stringify(RECONCILIATION_HELP) + JSON.stringify(Object.keys(RECONCILIATION_HELP).map(reconciliationTour));

test('reconciliation guide: the key follows the screen, in priority order', () => {
  const l = { view: 'list', loaded: true, rows: 4 };
  expect(reconciliationHelpKey({ view: 'list' })).toBe('list_loading');
  expect(reconciliationHelpKey({ view: 'list', listFailed: true, error: true })).toBe('list_error');
  expect(reconciliationHelpKey({ ...l, error: true, q: true })).toBe('error');
  // The exact reason the list is empty: the search, then the two boxes, then the tab.
  expect(reconciliationHelpKey({ ...l, rows: 0, q: true, supplier: true, archived: true })).toBe('empty_search');
  expect(reconciliationHelpKey({ ...l, rows: 0, rstate: true, archived: true })).toBe('empty_filter');
  expect(reconciliationHelpKey({ ...l, rows: 0, archived: true })).toBe('empty_archived');
  expect(reconciliationHelpKey({ ...l, rows: 0 })).toBe('empty');
  expect(reconciliationHelpKey({ ...l, q: true, supplier: true, toDo: true })).toBe('search');
  expect(reconciliationHelpKey({ ...l, supplier: true, rstate: true, toDo: true })).toBe('supplier');
  expect(reconciliationHelpKey({ ...l, rstate: true, toDo: true })).toBe('filtered');
  expect(reconciliationHelpKey({ ...l, archived: true, capped: true })).toBe('archived_capped');
  expect(reconciliationHelpKey({ ...l, archived: true })).toBe('archived');
  expect(reconciliationHelpKey({ ...l, toDo: true })).toBe('to_do');
  expect(reconciliationHelpKey(l)).toBe('list');

  const o = { view: 'one', loaded: true, status: 'receiving', intakeDone: true, clean: true, resolution: 'none' };
  expect(reconciliationHelpKey({ view: 'one' })).toBe('one_loading');
  expect(reconciliationHelpKey({ view: 'one', loadFailed: true, error: true })).toBe('one_error');
  // What the person is doing (a note typed, not saved) wins over a red message and the state.
  expect(reconciliationHelpKey({ ...o, noteDirty: true, error: true, clean: false })).toBe('note_unsaved');
  expect(reconciliationHelpKey({ ...o, error: true, clean: false })).toBe('one_action_error');
  expect(reconciliationHelpKey({ ...o, status: 'closed', resolution: 'open' })).toBe('one_archived');
  expect(reconciliationHelpKey({ ...o, status: 'reconciled', resolution: 'open' })).toBe('one_reconciled_open');
  expect(reconciliationHelpKey({ ...o, status: 'reconciled', resolution: 'settled' })).toBe('one_reconciled');
  expect(reconciliationHelpKey({ ...o, status: 'shipped' })).toBe('one');
  // A store order never gets a text about the close button.
  expect(reconciliationHelpKey({ ...o, byStore: true, clean: false, intakeDone: false })).toBe('one_store');
  expect(reconciliationHelpKey({ ...o, intakeDone: false, blind: true, clean: false })).toBe('one_receiving');
  expect(reconciliationHelpKey({ ...o, blind: true, clean: false })).toBe('one_blind');
  expect(reconciliationHelpKey({ ...o, clean: false, awaitingBoxes: true })).toBe('one_discrepancy');
  expect(reconciliationHelpKey({ ...o, clean: false, resolution: 'open' })).toBe('one_resolving');
  expect(reconciliationHelpKey({ ...o, clean: false, resolution: 'settled' })).toBe('one_settled');
  expect(reconciliationHelpKey({ ...o, awaitingBoxes: true, sizeOnly: true })).toBe('one_boxes_out');
  expect(reconciliationHelpKey({ ...o, sizeOnly: true })).toBe('one_sizes');
  expect(reconciliationHelpKey(o)).toBe('one_ready');
});

test('reconciliation guide: every text is a complete sentence, every step names what it lights up', () => {
  for (const [k, h] of Object.entries(RECONCILIATION_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = reconciliationTour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
  // The part the situation is about comes first; a list key never gets a step of the open order.
  expect(reconciliationTour('note_unsaved')[0].hl).toBe('Note to the supplier');
  expect(reconciliationTour('one_store')[0].hl).toBe('A store order');
  expect(reconciliationTour('supplier')[0].hl).toBe('The supplier’s count');
  expect(reconciliationTour('to_do').some((x) => x.sel === '.rcn-actions')).toBe(false);
  expect(reconciliationTour('one_ready').some((x) => x.sel === '.rcn-tabs')).toBe(false);
});

test('reconciliation guide: it quotes the chips and the buttons exactly as the screen prints them', () => {
  // Every chip the list can print (reconcileChipOf); a renamed chip fails here.
  const chips = [
    reconcileChipOf('reconciled'), reconcileChipOf('closed'), reconcileChipOf('receiving', null),
    reconcileChipOf('receiving', { intake_done: false }), reconcileChipOf('receiving', { intake_done: true, no_manifest: true }),
    reconcileChipOf('receiving', { intake_done: true, awaiting_boxes: true }),
    reconcileChipOf('receiving', { intake_done: true, size_diff_units: 1, received_units: 4, expected_units: 4 }),
    reconcileChipOf('receiving', { intake_done: true }),
  ].map((c) => c.label);
  expect(chips).toEqual(['Reconciled', 'Archived', 'To reconcile', 'Receiving', 'Received blind', 'Boxes still out', 'Partially reconciled · sizes to review', 'Matched · ready to close']);
  for (const label of chips) expect(allText, label).toContain(`“${label}”`);
  expect(reconcileChipOf('receiving', { intake_done: true, shortage: 2 }).label).toBe('2 discrepancies');
  expect(reconcileChipOf('receiving', { intake_done: true, shortage: 1 }).label).toBe('1 discrepancy');
  for (const label of ['Active', 'Archived', 'Supplier', 'Reconciled?', 'Not reconciled yet', 'Clear', 'Clear search', 'Clear the filter', 'see them', 'Bring back',
    '↻ Try again', '← All orders', '← All', 'Save note', 'Saved ✓', 'Copy report', 'Reconcile & close', 'Confirm & close', 'Sizes reviewed · close', 'Archive',
    'Bring back from archive', 'By size', 'By SKU', 'PDF', 'CSV', 'Prices', 'Per box', 'Whole order', 'What we received', 'Discrepancies by box',
    'Supplier contacted', 'Refund', 'Replacement', 'Write off', 'Save', 'Post', 'Send to supplier', 'Resolution', 'Internal notes', 'Note to the supplier', 'Mark audited', 'Audit store orders'])
    expect(allText, label).toContain(`“${label}”`);
});

// ---- the browser ----------------------------------------------------------------------------
const PO = (over = {}) => ({ id: 990201, po_code: 'PO-E2E-GUIDE-1', status: 'receiving', supplier_name: 'E2E Guide Supplier', tag_code: '', manifest_scope: 'box',
  unit_count: 4, box_count: 1, tracking_numbers: ['1ZE2EGUIDE0001'], lines: [{ sku: 'E2E-GUIDE-001', name: 'E2E Guide Runner', qty: 4, upcs: [] }],
  reconcile_note: null, resolution_state: 'none', comment_count: 0, created_at: '2026-12-27T15:00:00Z', ...over });
const SUM = (over = {}) => ({ expected_units: 4, received_units: 3, match: 1, shortage: 1, overage: 0, wrong_size: 0, wrong_sku: 0, size_diff: 0, size_diff_units: 0,
  awaiting: 0, unpacked: 0, awaiting_units: 0, unpacked_units: 0, never_packed_units: 0, packed_units: 0, shipped_units: 0, still_filling: false, clean: false, no_manifest: false, ...over });
const ROWS = [
  { sku: 'E2E-GUIDE-001', size: '9', name: 'E2E Guide Runner', expected: 2, received: 1, flag: 'shortage', short: 1, awaiting: 0, unpacked: 0, size_swap: 0, swap_sizes: [] },
  { sku: 'E2E-GUIDE-001', size: '10', name: 'E2E Guide Runner', expected: 2, received: 2, flag: 'match', short: 0, awaiting: 0, unpacked: 0, size_swap: 0, swap_sizes: [] },
];
const NO_RES = { steps: ['contacted', 'outcome', 'reference', 'settled'], done_count: 0, step_count: 4, state: 'none', shortfall: 0 };
const DETAIL = (po = {}, over = {}) => ({ ok: true, po: PO(po), rows: ROWS, summary: SUM(), intake_done: true, awaiting_boxes: false,
  resolution: NO_RES, steps: NO_RES.steps, comments: [], received_boxes: [], box_diffs: [], removed_boxes: [], ...over });

test('the list: a failed read says so with a way to read again, and the "?" follows the tabs, the search and the boxes', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/po/reconcile-list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load purchase orders.' }, 500)));
  await page.goto('/reconcile');
  const fab = page.getByTestId('page-guide');
  // It used to say "Loading…" for ever under the red message.
  await expect(page.getByTestId('rcn-list-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('rcn-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'list_error');

  await page.unroute('**/api/po/reconcile-list*');
  const active = [PO({ rc: { ...SUM(), intake_done: true, awaiting_boxes: false } }),
    PO({ id: 990202, po_code: 'PO-E2E-GUIDE-2', status: 'reconciled', supplier_name: 'E2E Other Supplier', rc: SUM({ clean: true, shortage: 0, received_units: 4, match: 2 }), reconciled_at: '2026-12-28T15:00:00Z' })];
  await page.route('**/api/po/reconcile-list*', (route) => route.fulfill(json({ ok: true, pos: active })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.po-card-wrap')).toHaveCount(2);
  await expect(page.getByTestId('rcn-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'to_do');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The two tabs');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);

  // The search, then a search that matches nothing.
  await page.getByRole('searchbox').fill('E2E-GUIDE-001');
  await expect(fab).toHaveAttribute('data-help', 'search');
  await page.getByRole('searchbox').fill('zzz-no-such-order');
  await expect(page.getByTestId('rcn-empty')).toContainText('Clear search');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.getByRole('button', { name: 'Clear search' }).click();

  // The two boxes.
  await page.route('**/api/po/archived*', (route) => route.fulfill(json({ ok: false, error: 'Could not load archived purchase orders.' }, 500)));
  await page.route('**/api/po/list*', (route) => route.fulfill(json({ ok: true, pos: [] })));
  await page.getByLabel('Reconciled or not').selectOption('done');
  await expect(page.locator('.po-card-wrap')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'filtered');
  await page.getByLabel('Reconciled or not').selectOption('');

  // The Archived tab cannot be read: said on that tab, and the Active tab still shows its orders.
  await page.getByRole('button', { name: 'Archived', exact: true }).click();
  await expect(page.getByTestId('rcn-list-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'list_error');
  await page.unroute('**/api/po/archived*');
  await page.route('**/api/po/archived*', (route) => route.fulfill(json({ ok: true, pos: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('rcn-empty')).toContainText('Nothing archived yet');
  // The read worked: the red message of the failed read is gone with it.
  await expect(page.getByTestId('rcn-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty_archived');
  await page.getByRole('button', { name: 'Active', exact: true }).click();
  await page.getByLabel('Supplier').selectOption('E2E Other Supplier');
  await expect(page.getByTestId('rcn-tally')).toContainText('1 reconciled');
  await expect(fab).toHaveAttribute('data-help', 'supplier');
});

test('one order: a failed read has a way back, an unsaved note is asked about, a failed post keeps its text, dates are EST', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/po/reconcile-list*', (route) => route.fulfill(json({ ok: true, pos: [] })));
  await page.route('**/api/po/reconciliation*', (route) => route.fulfill(json({ ok: false, error: 'Could not compute the reconciliation.' }, 500)));
  await page.goto('/ph/reconciliation?po=990201');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rcn-one-failed')).toContainText('This order was not loaded.');
  await expect(page.getByTestId('rcn-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'one_error');

  // 02:30 UTC on the 29th is 9:30 PM on the 28th in New York: the page must say the 28th.
  await page.unroute('**/api/po/reconciliation*');
  await page.route('**/api/po/reconciliation*', (route) => route.fulfill(json(DETAIL(
    { reconcile_note: 'Size 9 is on its way.', reconcile_note_by: 'E2E PH', reconcile_note_at: '2026-12-29T02:30:00Z' },
    { comments: [{ id: 1, kind: 'user', body: 'Asked Andrew.', author_name: 'E2E PH', created_at: '2026-12-29T02:30:00Z' }] }))));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.rcn-note-head')).toContainText('E2E PH · 2026-12-28 EST');
  await expect(page.locator('.rsl-msg-head')).toContainText('12/28, 9:30 PM EST');
  await expect(page.getByTestId('rcn-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'one_discrepancy');
  await fab.click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The result');
  await page.keyboard.press('Escape');

  // A post that fails keeps the text in the box (it used to be thrown away).
  await page.route('**/api/po/comment', (route) => route.fulfill(json({ ok: false, error: 'Could not post the note.' }, 500)));
  const compose = page.locator('.rsl-compose textarea');
  await compose.fill('Refund agreed for one pair.');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.getByTestId('rcn-error')).toContainText('Could not post the note.');
  await expect(compose).toHaveValue('Refund agreed for one pair.');
  await expect(fab).toHaveAttribute('data-help', 'one_action_error');

  // A note typed and not saved: the "?" turns to it, and leaving asks first.
  await page.locator('.rcn-note-input').fill('Size 9 arrives Thursday.');
  await expect(fab).toHaveAttribute('data-help', 'note_unsaved');
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.getByRole('button', { name: '← All' }).click();
  expect(asked).toContain('not saved yet');
  await expect(page.locator('.rcn-note-input')).toHaveValue('Size 9 arrives Thursday.');
  await page.route('**/api/po/note', (route) => route.fulfill(json({ ok: true, reconcile_note: 'Size 9 arrives Thursday.', reconcile_note_by: 'E2E PH', reconcile_note_at: '2026-12-29T16:00:00Z' })));
  await page.getByTestId('rcn-note-save').click();
  await expect(page.getByTestId('rcn-note-save')).toHaveText('Saved ✓');
  await expect(fab).toHaveAttribute('data-help', 'one_discrepancy');
  // Saved: leaving does not ask, and the red message does not follow to the list.
  await page.getByRole('button', { name: '← All' }).click();
  await expect(page.getByTestId('rcn-empty')).toBeVisible();
  await expect(page.getByTestId('rcn-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty');
});

test('one order: a store order has no close button here, a blind receipt does not say "of 0", an archived order stays open on Cancel', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/po/reconcile-list*', (route) => route.fulfill(json({ ok: true, pos: [] })));
  let detail = DETAIL({ by_store: true });
  await page.route('**/api/po/reconciliation*', (route) => route.fulfill(json(detail)));
  await page.goto('/reconcile?po=990201');
  const fab = page.getByTestId('page-guide');
  // The server refuses "Reconcile & close" on a store order, so the button is not offered.
  await expect(page.getByTestId('rcn-store-order')).toContainText('Mark audited');
  await expect(page.getByRole('button', { name: /close$/ })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'one_store');

  detail = DETAIL({}, { rows: [{ ...ROWS[1], expected: 0, flag: 'wrong_sku' }], summary: SUM({ expected_units: 0, received_units: 2, match: 0, shortage: 0, wrong_sku: 1, no_manifest: true }) });
  await page.reload();
  await expect(page.locator('[data-guide="rcn-head"]')).toContainText('received 2 units · no manifest');
  await expect(page.locator('[data-guide="rcn-head"]')).not.toContainText('of 0');
  await expect(page.getByRole('button', { name: 'Reconcile & close' })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'one_blind');

  detail = DETAIL({}, { summary: SUM({ received_units: 4, match: 2, shortage: 0, clean: true }), rows: [ROWS[1], { ...ROWS[1], size: '9' }] });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Confirm & close' })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'one_ready');

  // Archived: Cancel on the question keeps the order on the screen (it used to jump to the list).
  detail = DETAIL({ status: 'closed', reconciled_at: '2026-12-29T02:30:00Z' }, { summary: SUM({ received_units: 4, match: 2, shortage: 0, clean: true }) });
  await page.reload();
  await expect(fab).toHaveAttribute('data-help', 'one_archived');
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Bring back from archive' }).click();
  await expect(page.getByRole('button', { name: 'Bring back from archive' })).toBeVisible();

  detail = DETAIL({ status: 'reconciled', reconciled_at: '2026-12-29T02:30:00Z' }, { summary: SUM({ received_units: 4, match: 2, shortage: 0, clean: true }) });
  await page.reload();
  await expect(page.locator('.rcn-actions')).toContainText('Reconciled 2026-12-28 EST');
  await expect(fab).toHaveAttribute('data-help', 'one_reconciled');
});
