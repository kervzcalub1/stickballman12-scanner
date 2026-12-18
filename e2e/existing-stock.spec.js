// Existing Stock (kind='existing') — old stock counted in shelf by shelf.
// The invariant under test is the one that matters operationally: it lands shelved
// and already-listed, and the PH team never sees it. See docs/context/existing-stock.md.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);

let shelfCode = null;
let shelfSite = null;       // the saved location that shelf belongs to (locations.site_key)
let otherSite = null;       // a saved location that is NOT the shelf's
let batchId = null;
let vins = [];
const SITE_LABEL = { manheim: 'Manheim (Main)', up_to_hill: 'Up to Hill', kreadys_farm: "Kready's Farm", cristines_section: "Cristine's Section (House)" };
const commitAs = (page, body) => page.evaluate(async (b) => {
  const r = await fetch('/api/batches/commit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}` },
    body: JSON.stringify(b),
  });
  return { status: r.status, body: await r.json() };
}, body);

test.beforeAll(async () => {
  const rows = await q('SELECT code, site_key FROM locations WHERE active = true AND site_key IS NOT NULL ORDER BY id LIMIT 1');
  shelfCode = rows[0]?.code || null;
  shelfSite = rows[0]?.site_key || null;
  otherSite = shelfSite === 'up_to_hill' ? 'manheim' : 'up_to_hill';
});

test.afterAll(async () => {
  if (batchId) {
    await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
    await q('DELETE FROM batches WHERE id = $1', [batchId]);
  }
  const ids = (await q("SELECT DISTINCT batch_id FROM items WHERE sku LIKE 'E2E-EXLOC-%'")).map((r) => r.batch_id);
  if (ids.length) {
    await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [ids]);
    await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
    await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  }
  await pool.end();
});

test.describe('Existing Stock · intake', () => {
  // 2026-12-16: the count starts with WHERE (the saved list of warehouse locations, the same
  // dropdown as Receiving and the Recount). A shelf is optional.
  test('the screen asks WHERE first: nothing is scanned without a location', async ({ page }) => {
    await loginAs(page, 'warehouse');
    await page.goto('/existing-stock');
    // TopBar renders its title as a span inside .brand, not a heading role.
    await expect(page.locator('.topbar .brand')).toContainText('Existing Stock');
    const pick = page.getByTestId('exist-site');
    await expect(pick).toHaveValue('');
    await expect(pick.locator('option')).toContainText(['Pick where you are counting…', 'Manheim (Main)', 'Up to Hill', "Kready's Farm", "Cristine's Section (House)"]);
    await expect(page.getByPlaceholder(/Pick where you are counting first/i)).toBeVisible();
    // Save is dead until a location + pairs exist.
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    // A scan with no location is refused, in words.
    await page.getByPlaceholder(/Pick where you are counting first/i).fill('E2E-ANY-SKU');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.error')).toContainText('Pick where you are counting first.');
    await expect(page.locator('.dcard')).toHaveCount(0);

    // Picked: the scan field opens, the shelf is optional, and a refresh keeps the location.
    await pick.selectOption('up_to_hill');
    await expect(page.getByPlaceholder(/Scan a box UPC/i)).toBeVisible();
    await expect(page.getByTestId('exist-shelf-optional')).toContainText('Shelf — optional');
    await expect(page).toHaveURL(/site=up_to_hill/);
    await page.reload();
    await expect(page.getByTestId('exist-site')).toHaveValue('up_to_hill');
  });

  test('scanning a shelf of the picked location sets it; one from another location is refused', async ({ page }) => {
    test.skip(!shelfCode, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.goto(`/existing-stock?site=${shelfSite}`);
    await page.getByPlaceholder(/Scan a box UPC/i).fill(shelfCode);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    // Scoped to the target strip — the transient scan-flash banner also says
    // "Counting onto", which would make a bare text match ambiguous.
    await expect(page.locator('.shelve-target')).toContainText(shelfCode.split('-').slice(-2).join('-'));
    await expect(page.getByRole('button', { name: /Save shelf/i })).toBeDisabled();

    // The same shelf while counting at ANOTHER location: refused, naming where the shelf is.
    await page.goto(`/existing-stock?site=${otherSite}`);
    await page.getByPlaceholder(/Scan a box UPC/i).fill(shelfCode);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.error')).toContainText(`is at ${SITE_LABEL[shelfSite]}, not at ${SITE_LABEL[otherSite]}`);
    await expect(page.locator('.error')).toContainText('Change the location');
    await expect(page.locator('.shelve-target')).toHaveCount(0);
  });

  test('server: no shelf saves the pairs at the location as needs_shelf; a shelf of that location shelves them', async ({ page }) => {
    test.skip(!shelfCode, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.goto('/existing-stock');

    // No shelf, a location: what the screen sends since 2026-12-16.
    const loose = await commitAs(page, { kind: 'existing', batch: { origin: 'E2E exloc', inboundSite: otherSite },
      items: [{ name: 'E2E ExLoc', sku: 'E2E-EXLOC-1', size: '9', withBox: true }, { name: 'E2E ExLoc', sku: 'E2E-EXLOC-1', size: '10', withBox: true }] });
    expect(loose.status, JSON.stringify(loose.body)).toBe(200);
    expect(loose.body.shelved ?? null).toBeNull();
    const a = await q(`SELECT i.status, i.inbound_site, i.location_code, i.synced_shopify, b.kind, b.inbound_site AS batch_site
                         FROM items i JOIN batches b ON b.id = i.batch_id WHERE i.vin = ANY($1)`, [loose.body.vins]);
    expect(a).toHaveLength(2);
    for (const r of a) expect(r).toEqual({ status: 'needs_shelf', inbound_site: otherSite, location_code: null, synced_shopify: true, kind: 'existing', batch_site: otherSite });

    // A shelf of the SAME location: shelved, in stock, and filed under that location.
    const on = await commitAs(page, { kind: 'existing', locationCode: shelfCode, batch: { origin: 'E2E exloc', inboundSite: shelfSite },
      items: [{ name: 'E2E ExLoc', sku: 'E2E-EXLOC-2', size: '9', withBox: true }] });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.shelved?.updated).toBe(1);
    const b = (await q('SELECT status, inbound_site, location_code FROM items WHERE vin = ANY($1)', [on.body.vins]))[0];
    expect(b).toEqual({ status: 'in_stock', inbound_site: shelfSite, location_code: shelfCode });

    // A shelf of ANOTHER location: refused in plain words, and nothing is written.
    const before = (await q("SELECT count(*)::int AS n FROM batches WHERE kind = 'existing'"))[0].n;
    const bad = await commitAs(page, { kind: 'existing', locationCode: shelfCode, batch: { origin: 'E2E exloc', inboundSite: otherSite },
      items: [{ name: 'E2E ExLoc', sku: 'E2E-EXLOC-3', size: '9', withBox: true }] });
    expect(bad.status).toBe(409);
    expect(bad.body.error).toContain(`is at ${SITE_LABEL[shelfSite]}, not at ${SITE_LABEL[otherSite]}`);
    expect(bad.body.error).toContain('Change the location, or scan a shelf at');
    expect((await q("SELECT count(*)::int AS n FROM batches WHERE kind = 'existing'"))[0].n).toBe(before);
    expect(await q("SELECT 1 FROM items WHERE sku = 'E2E-EXLOC-3'")).toHaveLength(0);

    // A location nobody saved: 400. Neither a location, a shelf nor noShelf: 400 (a dropped field fails loudly).
    const unknown = await commitAs(page, { kind: 'existing', batch: { inboundSite: 'e2e_nobody_saved_this' }, items: [{ name: 'X', sku: 'E2E-EXLOC-4', size: '9', withBox: true }] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toMatch(/not in the saved list/);
    const none = await commitAs(page, { kind: 'existing', items: [{ name: 'X', sku: 'E2E-EXLOC-4', size: '9', withBox: true }] });
    expect(none.status).toBe(400);
    expect(await q("SELECT 1 FROM items WHERE sku = 'E2E-EXLOC-4'")).toHaveLength(0);
  });

  test('commit lands the pairs shelved, already-synced, and invisible to PH', async ({ page, request }) => {
    test.skip(!shelfCode, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.goto('/existing-stock');

    // Drive the real endpoint from the authenticated page context (the product
    // lookup itself hits a third-party catalogue, so the UI loop isn't asserted
    // here — the screen's own scan/shelf wiring is covered by the tests above).
    const res = await page.evaluate(async (code) => {
      const r = await fetch('/api/batches/commit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}`,
        },
        body: JSON.stringify({
          kind: 'existing',
          locationCode: code,
          batch: { origin: 'E2E back room' },
          items: [
            { name: 'E2E Existing A', sku: 'E2E-EXIST-A', size: '9', withBox: true },
            { name: 'E2E Existing A', sku: 'E2E-EXIST-A', size: '10', withBox: true },
          ],
        }),
      });
      return { status: r.status, body: await r.json() };
    }, shelfCode);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.shelved?.updated).toBe(2);
    vins = res.body.vins;

    const rows = await q(
      `SELECT i.status, i.location_code, i.added_to_intel_inv, i.synced_alias,
              i.synced_stockx, i.synced_shopify, b.kind, b.id AS batch_id
         FROM items i JOIN batches b ON b.id = i.batch_id
        WHERE i.vin = ANY($1)`, [vins]);
    batchId = rows[0].batch_id;

    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.kind).toBe('existing');
      expect(r.status).toBe('in_stock');           // shelved on commit, no needs_shelf hop
      expect(r.location_code).toBe(shelfCode);
      expect(r.added_to_intel_inv).toBe(true);     // already live on II + the stores
      expect(r.synced_alias).toBe(true);
      expect(r.synced_stockx).toBe(true);
      expect(r.synced_shopify).toBe(true);
    }
  });

  test('a bad shelf is refused BEFORE any batch is created', async ({ page }) => {
    await loginAs(page, 'warehouse');
    await page.goto('/existing-stock');
    const before = (await q("SELECT count(*)::int AS n FROM batches WHERE kind = 'existing'"))[0].n;
    const res = await page.evaluate(async () => {
      const r = await fetch('/api/batches/commit', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}`,
        },
        body: JSON.stringify({
          kind: 'existing',
          locationCode: 'MNH-WH-NOPE-99',
          items: [{ name: 'X', sku: 'X', size: '9', withBox: true }],
        }),
      });
      return { status: r.status, body: await r.json() };
    });
    expect(res.status).toBe(404);
    const after = (await q("SELECT count(*)::int AS n FROM batches WHERE kind = 'existing'"))[0].n;
    expect(after, 'a rejected shelf must not leave an orphan batch behind').toBe(before);
  });

  test('existing stock is invisible to the PH team', async ({ page }) => {
    test.skip(!vins.length, 'commit test did not run');
    await loginAs(page, 'ph_team');
    // The grid's own read, not 'networkidle': every page now holds its live-update stream
    // open (docs/context/live-updates.md), so the network is never idle.
    const listed = page.waitForResponse((r) => r.url().includes('/api/ph/list') && r.ok());
    await page.goto('/ph/new-inventory');
    await listed;
    // The SKU counted in above must not appear anywhere on the PH worklist.
    await expect(page.locator('body')).not.toContainText('E2E-EXIST-A');
  });

  // Owner, 2026-12-18: a rescale is how the warehouse corrects what it holds, however the
  // pair first came in. It used to be refused (409). Now it goes on PH's Rescale list —
  // and only there — until PH marks it restocked.
  test('rescanning existing stock for Rescale puts it on the PH Rescale list, nowhere else', async ({ page }) => {
    test.skip(!vins.length, 'commit test did not run');
    await loginAs(page, 'warehouse');
    await page.goto('/');
    const res = await page.evaluate(async (vin) => {
      const r = await fetch('/api/items/rescale', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}`,
        },
        body: JSON.stringify({ vin, status: 'in_stock' }),
      });
      return { status: r.status, body: await r.json() };
    }, vins[0]);
    expect(res.status).toBe(200);
    expect((await q('SELECT restock_pending FROM items WHERE vin = $1', [vins[0]]))[0].restock_pending).toBe(true);

    await loginAs(page, 'ph_team');
    await page.goto('/');
    const read = (kind) => page.evaluate(async (k) => {
      const r = await fetch(`/api/ph/list?kind=${k}`, { headers: { authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}` } });
      return JSON.stringify(await r.json());
    }, kind);
    expect(await read('rescale')).toContain(vins[0]);
    expect(await read('receiving'), 'never on New Inventory').not.toContain(vins[0]);
    // PH can work the row (a note here; price and store ticks go through the same save).
    const saved = await page.evaluate(async (vin) => {
      const r = await fetch('/api/ph/update', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}` }, body: JSON.stringify({ vin, fields: { ph_note: 'e2e rescale old stock' }, baseEditedAt: null }) });
      return r.status;
    }, vins[0]);
    expect(saved).toBe(200);
    expect((await q('SELECT ph_note FROM items WHERE vin = $1', [vins[0]]))[0].ph_note).toBe('e2e rescale old stock');
    // Restocked: the flag clears and the pair is out of PH's world again.
    const done = await page.evaluate(async (vin) => {
      const r = await fetch('/api/items/restock-done', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}` }, body: JSON.stringify({ vins: [vin] }) });
      return r.status;
    }, vins[0]);
    expect(done).toBe(200);
    expect(await read('rescale')).not.toContain(vins[0]);
  });
});

// The cart loop + what happens after Save. The product catalogue is a third party,
// so it's stubbed — that's what makes the screen's own logic testable.
test.describe('Existing Stock · cart loop and post-commit', () => {
  let shelfCode2 = null; let shelfSite2 = null;

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/sku-search', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, product: { name: 'Stub Shoe', sku: 'E2E-CART-1', sizes: ['8', '9', '10'], scannedSize: '9', image: '', upc: '' } }),
    }));
  });

  test.beforeAll(async () => {
    const s2 = (await q('SELECT code, site_key FROM locations WHERE active = true AND site_key IS NOT NULL ORDER BY id LIMIT 1'))[0];
    shelfCode2 = s2?.code || null; shelfSite2 = s2?.site_key || null;
  });

  test.afterAll(async () => {
    const ids = (await q("SELECT DISTINCT batch_id FROM items WHERE sku = 'E2E-CART-1'")).map((r) => r.batch_id);
    if (ids.length) {
      await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [ids]);
      await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
      await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
    }
  });

  test('rescan bumps qty, and Save is blocked until every row has a size', async ({ page }) => {
    test.skip(!shelfCode2, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.setViewportSize({ width: 390, height: 844 });
    // No shelf: the location alone is enough to count (the shelf is optional).
    await page.goto('/existing-stock?site=up_to_hill');

    await page.getByPlaceholder(/Scan a box UPC/i).fill('CARTCODEA');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.dcard')).toHaveCount(1);

    // routeScan dedupes an identical code for 1200ms (gun/camera re-reads), so a
    // rescan inside that window is silently swallowed — use a different code string
    // that resolves to the same SKU, or this asserts nothing.
    await page.getByPlaceholder(/Scan a box UPC/i).fill('CARTCODEB');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.dcard')).toHaveCount(1);          // bumped, not stacked
    await expect(page.locator('.dcard .qty-ctl b').first()).toHaveText('2');

    // Clearing the size must block the save — a sizeless pair can't be counted in.
    await page.locator('.dcard select').selectOption('');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await page.locator('.dcard select').selectOption('9');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

    // With pairs not saved yet, the LOCATION cannot be changed (they would be filed under the
    // wrong place) - the same refusal as switching shelves.
    await page.getByTestId('exist-site').selectOption('manheim');
    await expect(page.locator('.error')).toContainText('Save or clear these pairs before changing the location.');
    await expect(page.getByTestId('exist-site')).toHaveValue('up_to_hill');
    await expect(page.locator('.dcard')).toHaveCount(1);
  });

  test('Save with no shelf: the pairs carry the location, wait as needs_shelf, and the location stays picked', async ({ page }) => {
    await loginAs(page, 'warehouse');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/existing-stock?site=up_to_hill');
    await page.getByPlaceholder(/Scan a box UPC/i).fill('CARTCODED');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.dcard')).toHaveCount(1);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.modal')).toContainText('Count 1 pair at Up to Hill?');
    await page.getByRole('button', { name: /Confirm — count them here/i }).click();
    await expect(page.locator('.print-dialog')).toBeVisible();
    await page.locator('.print-dialog').getByRole('button', { name: /Cancel/i }).click();
    await expect(page.locator('.modal')).toContainText(/saved at Up to Hill, with no shelf/i);

    const rows = await q(`SELECT i.status, i.inbound_site, i.location_code, b.kind, b.inbound_site AS batch_site
                            FROM items i JOIN batches b ON b.id = i.batch_id
                           WHERE i.sku = 'E2E-CART-1' AND i.inbound_site = 'up_to_hill' ORDER BY i.id DESC LIMIT 1`);
    expect(rows[0]).toEqual({ status: 'needs_shelf', inbound_site: 'up_to_hill', location_code: null, kind: 'existing', batch_site: 'up_to_hill' });

    await page.getByRole('button', { name: 'Count more' }).click();
    await expect(page.getByTestId('exist-site')).toHaveValue('up_to_hill');   // stays picked across saves
    await expect(page.locator('.dcard')).toHaveCount(0);
  });

  test('after Save: labels first, then the summary — and Print again re-opens them', async ({ page }) => {
    test.skip(!shelfCode2, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/existing-stock?site=${shelfSite2}`);
    await page.getByPlaceholder(/Scan a box UPC/i).fill(shelfCode2);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('.shelve-target')).toBeVisible();
    await page.getByPlaceholder(/Scan a box UPC/i).fill('CARTCODEC');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /Save shelf/i }).click();
    await page.getByRole('button', { name: /Confirm — count onto this shelf/i }).click();

    // The pairs carry no VIN stickers yet, so the print dialog leads — and the
    // summary must NOT be stacked underneath it (two modals at once).
    await expect(page.locator('.print-dialog')).toBeVisible();
    await expect(page.locator('.modal:not(.print-dialog)')).toHaveCount(0);

    // The dialog has to be usable on the phone this is done from — nothing off-screen
    // at 390px, and Print live only once the PDF is actually built.
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('.print-dialog');
      return el.scrollWidth - el.clientWidth;
    });
    expect(overflow, 'print dialog must not overflow a 390px phone').toBeLessThanOrEqual(0);
    await expect(page.locator('.print-dialog').getByRole('button', { name: 'Print', exact: true })).toBeEnabled();
    for (const name of [/Cancel/i, /Print/i]) {
      const b = await page.locator('.print-dialog').getByRole('button', { name }).boundingBox();
      expect(b.x + b.width, `${name} must be on-screen`).toBeLessThanOrEqual(390);
    }

    await page.locator('.print-dialog').getByRole('button', { name: /Cancel/i }).click();
    await expect(page.locator('.modal')).toContainText(/counted in/i);

    // This button read from `labels`, which closing had just set to null — so it was
    // permanently dead. It now reads the items off `done`.
    await page.getByRole('button', { name: /Print VIN labels again/i }).click();
    await expect(page.locator('.print-dialog')).toBeVisible();
  });
});

// Warehouse staff pulling a shoe need to know it's pre-system stock BEFORE they
// pull it. Fixtures put the same SKU on one shelf in both kinds, so the views have
// to actually distinguish them rather than just render a chip somewhere.
test.describe('Existing Stock · Locate Shoe indicator', () => {
  let exB = null; let rcB = null; let shelf = null;

  test.beforeAll(async () => {
    shelf = (await q('SELECT * FROM locations WHERE active = true ORDER BY id LIMIT 1'))[0];
    if (!shelf) return;
    const db = await import('../api/_lib/db.js');
    exB = await db.createBatch({ kind: 'existing', origin: 'Back room' }, 'e2e');
    const ex = await db.insertItems(exB.id, [{ sku: 'E2E-LOC-1', size: '9', name: 'E2E Locate Test', withBox: true, status: 'needs_shelf' }], 'e2e', null);
    await db.insertIntakeEvents(ex.map((r) => r.id), 'e2e', 'existing');
    rcB = await db.createBatch({ kind: 'receiving', supplier: 'S', tracking: 'E2ELOC1' }, 'e2e');
    const rc = await db.insertItems(rcB.id, [{ sku: 'E2E-LOC-1', size: '10', name: 'E2E Locate Test', withBox: true, status: 'needs_shelf' }], 'e2e', null);
    await db.insertIntakeEvents(rc.map((r) => r.id), 'e2e', 'receiving');
    await db.shelveItems({ location: shelf, units: [...ex, ...rc].map((r) => ({ vin: r.vin })), createdBy: 'e2e' });
  });

  test.afterAll(async () => {
    const ids = [exB?.id, rcB?.id].filter(Boolean);
    if (!ids.length) return;
    await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
    await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  });

  test('a search flags the existing pair and leaves the received one alone', async ({ page }) => {
    test.skip(!shelf, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/locations');
    await page.getByPlaceholder(/Find a shoe/i).first().fill('E2E-LOC-1');
    await page.keyboard.press('Enter');

    // Header carries it too: with several hits the group collapses, so a chip only
    // on the unit rows would be invisible while scanning the list.
    await expect(page.locator('.loc-group-name .inv-existing-chip')).toContainText(/Part existing/i);

    const exRow = page.locator('.loc-unit-row', { hasText: 'US 9' });
    await expect(exRow.locator('.inv-existing-chip')).toBeVisible();
    await expect(page.locator('.loc-unit-row', { hasText: 'US 10' }).locator('.inv-existing-chip')).toHaveCount(0);

    // The chip must not crowd out the VIN — it's the number you actually scan.
    // Laid out inline, it ellipsed the VIN to zero width at 390px.
    const box = await exRow.locator('.loc-unit-vin').boundingBox();
    expect(box.width, 'VIN must stay legible beside the chip').toBeGreaterThan(60);
    await expect(exRow.locator('.loc-unit-vin')).toContainText('SBM-');
  });

  test('the shelf contents view flags it as well', async ({ page }) => {
    test.skip(!shelf, 'no active shelf locations seeded');
    await loginAs(page, 'warehouse');
    await page.setViewportSize({ width: 390, height: 844 });
    // The tile drill-down is the only path through listItemsAtLocation (searching a
    // shelf code goes via the shoe search), so this covers the b.kind column there.
    await page.goto('/locations/manheim-main-shed/warehouse-rows/a/a1/1');
    await expect(page.locator('.loc-item').first()).toBeVisible();
    // Scope by SKU as well as size — the commit test above leaves its own pairs on
    // this same shelf until the file-level afterAll, so size alone matches two shoes.
    const onShelf = (size) => page.locator('.loc-item').filter({ hasText: 'E2E-LOC-1' }).filter({ hasText: size });
    await expect(onShelf('US 9').locator('.inv-existing-chip')).toBeVisible();
    await expect(onShelf('US 10').locator('.inv-existing-chip')).toHaveCount(0);
  });
});
