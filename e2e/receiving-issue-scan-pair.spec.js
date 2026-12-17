// Issues step: "Problem with one pair?" — scan or type ONE 1ID and the problem is started
// on that pair (the warehouse's ask, 2026-12-16). Before this the only way was "+ Add
// issue", then find the pair in a list of every 1ID in the box.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { findUnitByCode, assignIssueVins, issueHoldingVin } from '../src/lib/inboundIssues.js';
import { stubClaimUploads, shootClaim } from './helpers/claimPhotos.js';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const SKU = 'ZZZ-ISSUEPAIR-1';
const RUN = 9996;
let stickers = [];

// Leave nothing behind (a failed run's batch included): cases, held pairs, the batch.
async function wipe() {
  const ids = (await q('SELECT DISTINCT batch_id FROM items WHERE sku = $1', [SKU])).map((r) => r.batch_id).filter(Boolean);
  await q(`DELETE FROM inbound_issue_events WHERE issue_id IN (SELECT id FROM inbound_issues WHERE batch_id = ANY($1::bigint[]) OR vin LIKE 'SBM-R-96%')`, [ids]);
  await q(`DELETE FROM inbound_issues WHERE batch_id = ANY($1::bigint[]) OR vin LIKE 'SBM-R-96%'`, [ids]);
  await q('DELETE FROM shipment_issues WHERE batch_id = ANY($1::bigint[])', [ids]);
  await q('DELETE FROM items WHERE sku = $1', [SKU]);
  await q('DELETE FROM batches WHERE id = ANY($1::bigint[])', [ids]);
  await q('DELETE FROM vin_stock WHERE run_id = $1', [RUN]);
}
test.beforeAll(async () => {
  await wipe();
  const rows = await q(
    `INSERT INTO vin_stock (vin, run_id, printed_by)
     SELECT 'SBM-R-96' || lpad(g::text, 4, '0'), $1, 'e2e-issuepair' FROM generate_series(1, 2) g RETURNING vin`, [RUN]);
  stickers = rows.map((r) => r.vin).sort();
});
test.afterAll(async () => {
  await wipe();
  await pool.end();
});

test('a code finds its pair: the whole 1ID, or the end of exactly one', () => {
  const units = [{ vin: 'SBM-R-035601' }, { vin: 'SBM-R-035604' }, { vin: 'SBM-R-045601' }];
  expect(findUnitByCode(units, 'sbm-r-035604').unit.vin).toBe('SBM-R-035604');
  expect(findUnitByCode(units, ' 5604 ').unit.vin).toBe('SBM-R-035604');
  expect(findUnitByCode(units, '5601')).toEqual({ unit: null, why: 'many' });
  expect(findUnitByCode(units, '035601').unit.vin).toBe('SBM-R-035601');
  expect(findUnitByCode(units, '9999')).toEqual({ unit: null, why: 'none' });
  expect(findUnitByCode(units, '04')).toEqual({ unit: null, why: 'many' });   // too short to mean one pair
  expect(findUnitByCode(units, '')).toEqual({ unit: null, why: 'empty' });
  // Only DIGITS read off a sticker count as "the end of a 1ID": a box barcode, a link or a
  // letters-and-digits tail that happens to end like a pair must never pick it.
  expect(findUnitByCode(units, 'R-035604')).toEqual({ unit: null, why: 'none' });
  expect(findUnitByCode(units, 'https://x.test/p/035604')).toEqual({ unit: null, why: 'none' });
  expect(findUnitByCode([{ vin: 'SBM-261216-000123' }], '261216000123')).toEqual({ unit: null, why: 'none' });   // a 12-digit UPC
  expect(findUnitByCode([{ vin: 'SBM-261216-000123' }], '0123').unit.vin).toBe('SBM-261216-000123');
});

test('one pair, one Step 4 case: the first issue that names a 1ID keeps it', () => {
  const rows = [
    { type: 'damaged_pair', vins: ['sbm-r-1', 'SBM-R-2', 'SBM-R-1'] },
    { type: 'mismatched', vins: ['SBM-R-2', 'SBM-R-3', 'SBM-R-9'] },
    { type: 'box_no_lid', vins: ['SBM-R-4'] },          // opens no case -> holds nobody
    { type: 'other' },
  ];
  expect(assignIssueVins(rows, (v) => v !== 'SBM-R-9')).toEqual([['SBM-R-1', 'SBM-R-2'], ['SBM-R-3'], [], []]);
  const issues = [{ key: 1, vins: ['A'] }, { key: 2, vins: [] }];
  expect(issueHoldingVin(issues, 'A', 2).key).toBe(1);
  expect(issueHoldingVin(issues, 'A', 1)).toBeNull();
});

test('scanning a 1ID on the Issues step starts the problem on that pair', async ({ page }) => {
  await page.addInitScript(() => {
    const cur = JSON.parse(localStorage.getItem('sb_prefs') || '{}');
    localStorage.setItem('sb_prefs', JSON.stringify({ ...cur, rawVins: true }));
  });
  await loginAs(page, 'warehouse');
  await stubClaimUploads(page, 'issuepair');
  await page.route('**/api/sku-search', (route) => route.fulfill({
    json: { ok: true, product: { name: 'Issue Pair Runner', sku: SKU, image: '', source: 'manual', scannedSize: '9', sizes: ['9'] } },
  }));
  await page.goto('/receiving');
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(`E2E-ISSUEPAIR-${Date.now()}`);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.getByTestId('inbound-site').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next →' }).click();

  const scan = async (code) => {
    await page.locator('.scanbar input').first().fill(code);
    await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  };
  const line = page.locator(`.recv-item[data-sku="${SKU}"]`);
  for (const s of stickers) {
    await scan(SKU);
    await expect(line).toHaveClass(/needs-fix/, { timeout: 10_000 });
    await scan(s);
    await expect(line).not.toHaveClass(/needs-fix/);
  }
  await page.getByRole('button', { name: 'Review →' }).click();
  await expect(page.getByText('Review (2 units')).toBeVisible();
  await page.getByRole('button', { name: 'Next →' }).click();

  const box = page.locator('[data-issue-vin-add]');
  await expect(box).toContainText('Problem with one pair?');
  const field = box.getByLabel('1ID of the pair with the problem');

  // A code that is on no pair here says so, and adds nothing.
  await field.fill('SBM-R-000000');
  await field.press('Enter');
  await expect(box.locator('.error')).toContainText('is not a 1ID on a pair in this box');
  await expect(page.locator('.issue-row')).toHaveCount(0);

  // The last digits are enough when only one pair ends with them (the gun sends Enter).
  await field.fill(stickers[1].slice(-4));
  await field.press('Enter');
  const row = page.locator('.issue-row');
  await expect(row).toHaveCount(1);
  await expect(box.locator('.ok-line')).toContainText(`Added for ${stickers[1]}`);
  await expect(field).toHaveValue('');
  await expect(row.locator('select').first()).toHaveValue('damaged_pair');
  await expect(row.locator('.issue-on-chip')).toHaveCount(1);
  await expect(row.locator('.issue-on-chip')).toContainText(stickers[1]);
  await expect(row.locator('.ii-pairpick-row.on')).toHaveCount(1);
  await expect(row.locator('.ii-pairpick-row.on')).toContainText(stickers[1]);
  await expect(row.getByPlaceholder('Description')).toBeFocused();

  // A second pair is its own issue; the × on a chip takes the pair off again.
  await field.fill(stickers[0]);
  await box.getByRole('button', { name: '＋ Issue on this pair' }).click();
  await expect(page.locator('.issue-row')).toHaveCount(2);
  await expect(page.locator('.issue-row').nth(1).locator('.issue-on-chip')).toContainText(stickers[0]);
  await page.locator('.issue-row').nth(1).getByRole('button', { name: `Take ${stickers[0]} off this issue` }).click();
  await expect(page.locator('.issue-row').nth(1).locator('.issue-on-chip')).toHaveCount(0);

  // The tick list of ANOTHER issue can't take a pair that already has one (one pair, one case).
  await page.getByRole('button', { name: '+ Add issue' }).click();
  const third = page.locator('.issue-row').nth(2);
  await third.getByRole('button', { name: 'Is it about certain pairs? Pick them…' }).click();
  const takenRow = third.locator('.ii-pairpick-row', { hasText: stickers[1] });
  await expect(takenRow).toContainText('already on another issue');
  await expect(takenRow.locator('input')).toBeDisabled();
  // A problem that opens no case holds nobody: the pair comes off and the row says so.
  await third.locator('.ii-pairpick-row', { hasText: stickers[0] }).locator('input').check();
  await expect(third.locator('.issue-on-chip')).toHaveCount(1);
  await third.locator('select').first().selectOption('box_no_lid');
  await expect(third.locator('.issue-on-chip')).toHaveCount(0);
  await expect(third.locator('[data-issue-nohold]')).toContainText('does not hold a pair');
  await third.locator('button.remove').click();
  await expect(page.locator('.issue-row')).toHaveCount(2);

  // The same 1ID scanned twice never makes a second issue on that pair.
  await field.fill(stickers[1]);
  await field.press('Enter');
  await expect(page.locator('.issue-row')).toHaveCount(2);
  await expect(box.locator('.ok-line')).toContainText('already has an issue');

  // Phones: nothing sideways at 390 and 360 wide, with the block, a chip and the pair list on screen.
  for (const w of [390, 360]) {
    await page.setViewportSize({ width: w, height: 800 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `horizontal overflow at ${w}px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Save: the 2nd row has no pair (took it off) -> drop it; row 1 carries the described problem.
  await page.locator('.issue-row').nth(1).locator('button.remove').click();
  await expect(page.locator('.issue-row')).toHaveCount(1);
  await page.locator('.issue-row').first().getByPlaceholder('Description').fill('sole separated, e2e scanned pair');
  await shootClaim(page, ['label', 'pairs', 'slip']);

  // The named pair leaves the box (count lowered on Review): the issue must NOT quietly save
  // as a problem about the whole delivery with nobody held. Refused until it is taken off.
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(page.getByText('Review (2 units')).toBeVisible();
  await page.locator('.qty-stepper.sm button').first().click();
  await expect(page.getByText('Review (1 unit')).toBeVisible();
  await page.getByRole('button', { name: 'Next →' }).click();
  const only = page.locator('.issue-row').first();
  await expect(only.locator('[data-issue-gone]')).toContainText(`${stickers[1]} is no longer in this box`);
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await expect(page.locator('.error.mt')).toContainText('no longer in this box');
  await only.getByRole('button', { name: 'Take it off' }).click();
  await expect(only.locator('[data-issue-gone]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await expect(page.locator('.error.mt')).toContainText('Tick which pair');
  await only.locator('.ii-pairpick-row', { hasText: stickers[0] }).locator('input').check();

  await page.getByRole('button', { name: 'Finish batch' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 15_000 });

  const held = await q(`SELECT vin, status FROM items WHERE sku = $1 ORDER BY vin`, [SKU]);
  expect(held.map((r) => r.vin)).toEqual([stickers[0]]);
  expect(held[0].status).toBe('issue');
  const cases = await q(`SELECT vin, type, scope FROM inbound_issues WHERE vin = ANY($1::text[])`, [stickers]);
  expect(cases).toHaveLength(1);
  expect(cases[0]).toMatchObject({ vin: stickers[0], type: 'dirty', scope: 'pair' });
  // The pair is held by its case, its sibling is not.
});
