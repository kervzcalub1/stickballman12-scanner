// Manifest discrepancy reports (docs/context/manifest-reports.md).
//
// The owner's ask: the paper in a parcel says 4 pairs, the box holds 2. The warehouse
// reports it with a photo of the boxes and a photo of the manifest, the PH team is told,
// and it is on Inbound Issues (one page since 2026-12-05, supplier orders and online orders
// kept apart). What has to hold:
//   · no photos, no report (both kinds are required);
//   · it needs no batch, no order on file: a parcel can be reported before it is received;
//   · it is an inbound-issues case, so PH takes it the usual way, and one parcel is one case;
//   · the page shows the counts, the rows that differ and the two sets of photos.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { groupManifestReports, groupSummary, groupGapWords, reportIdentity, issueCards, movedManifestUrl, caseSupplier } from '../src/lib/manifestReports.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const STORE = `E2E MR Store ${stamp}`;
const TRACK = `1ZE2EMR${stamp}0001`;
const WH_USER = { uid: 990201, username: 'e2e_mr_wh', name: 'E2E MR Brent', role: 'warehouse' };
const PH_USER = { uid: 990202, username: 'e2e_mr_ph', name: 'E2E MR Ruby', role: 'ph_team' };
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const WH = auth(WH_USER); const PH = auth(PH_USER);
const BOX = 'https://example.com/e2e-mr-boxes.jpg';
const SLIP = 'https://example.com/e2e-mr-slip.jpg';
const LABEL = 'https://example.com/e2e-mr-label.jpg';
const report = (request, data, headers = WH) => request.post('/api/inbound-issues/manifest-report', { headers, data });
let caseId; let supplierCaseId;
test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  await q(`DELETE FROM inbound_issue_events WHERE issue_id IN (SELECT id FROM inbound_issues WHERE supplier = $1)`, [STORE]);
  await q(`DELETE FROM inbound_issues WHERE supplier = $1`, [STORE]);
  await pool.end();
});

test('a report needs both photos and a real difference, then opens one urgent case', async ({ request }) => {
  test.setTimeout(120_000);   // the first call on a fresh dev server compiles the handlers
  const base = { origin: 'online', tracking: TRACK.replace(/(.{4})/g, '$1 ').toLowerCase(), store: STORE, orderNumber: 'W123456',
    lines: [{ shoe: 'Air Max 90 · DH8010-100', size: '9', listed: 2, got: 1 }, { shoe: 'Air Max 90 · DH8010-100', size: '10', listed: 2, got: 1 }] };

  // The shipping label first: the store asks for it before it looks at a claim (Alex, 2026-11-20).
  let r = await report(request, { ...base, boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toMatch(/photo of the shipping label/i);
  r = await report(request, { ...base, labelPhotos: [LABEL], manifestPhotos: [SLIP] });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toMatch(/photo of the boxes/i);
  r = await report(request, { ...base, labelPhotos: [LABEL], boxPhotos: [BOX] });
  expect(r.status()).toBe(400);
  expect((await r.json()).error).toMatch(/photo of the manifest/i);
  // Same count on both sides and nothing said about what differs: not a report.
  r = await report(request, { origin: 'online', store: STORE, listed: 3, got: 3, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(r.status()).toBe(400);
  // A supplier account has no business here.
  r = await report(request, { ...base, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] }, auth({ uid: 990203, username: 'e2e_mr_sup', name: 'E2E MR Sup', role: 'supplier' }));
  expect(r.status()).toBe(403);

  r = await report(request, { ...base, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP], note: 'box was re-taped' });
  expect(r.ok(), await r.text()).toBeTruthy();
  const { row } = await r.json();
  caseId = row.id;
  expect(row).toMatchObject({ type: 'manifest', scope: 'shipment', status: 'open', source: 'manifest',
    expected_count: 4, received_count: 2, supplier: STORE, tracking_number: TRACK, batch_id: null, reported_by: WH_USER.name });
  expect(row.photos).toEqual([LABEL, BOX, SLIP]);
  expect(row.manifest).toMatchObject({ origin: 'online', store: STORE, orderNumber: 'W123456', boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(row.manifest.lines).toHaveLength(2);
  expect(row.description).toContain('lists 4 pairs; 2 in the box (SHORT by 2)');
  expect(row.description).toContain('size 9: manifest 2, in the box 1');

  // The same parcel again (number typed plainly this time) is the same case, not a twin.
  r = await report(request, { origin: 'online', tracking: TRACK, store: STORE, listed: 4, got: 2, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(r.status()).toBe(409);
  expect((await r.json()).caseId).toBe(caseId);

  // No tracking number and only the two totals is still a report.
  r = await report(request, { origin: 'supplier', store: STORE, listed: 6, got: 5, noLabel: true, boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(r.ok(), await r.text()).toBeTruthy();
  const sup = (await r.json()).row;
  supplierCaseId = sup.id;
  expect(sup).toMatchObject({ expected_count: 6, received_count: 5, tracking_number: null, order_source: 'supplier' });
  expect(row.order_source).toBe('online');
});

test('it is on the page list, and PH takes it like any case', async ({ request }) => {
  let list = await (await request.get('/api/inbound-issues/list?view=open', { headers: PH })).json();
  expect(list.canWork).toBe(true);
  expect(list.rows.some((x) => x.id === caseId)).toBe(true);
  expect(list.counts.open).toBeGreaterThanOrEqual(2);
  // The warehouse reads the list but cannot take a case.
  const wh = await (await request.get('/api/inbound-issues/list?view=open', { headers: WH })).json();
  expect(wh.canWork).toBe(false);
  // Two piles, never mixed: the online order's parcel on one, the supplier's on the other.
  const online = await (await request.get('/api/inbound-issues/list?view=open&from=online', { headers: PH })).json();
  const supplier = await (await request.get('/api/inbound-issues/list?view=open&from=supplier', { headers: PH })).json();
  expect(online.rows.every((x) => x.order_source === 'online')).toBe(true);
  expect(supplier.rows.every((x) => x.order_source === 'supplier')).toBe(true);
  expect(online.rows.some((x) => x.id === caseId)).toBe(true);
  expect(online.rows.some((x) => x.id === supplierCaseId)).toBe(false);
  expect(supplier.rows.some((x) => x.id === supplierCaseId)).toBe(true);
  expect(supplier.rows.some((x) => x.id === caseId)).toBe(false);
  // The count is of every open case; the list is capped at 1,500 rows.
  for (const l of [online, supplier]) {
    if (l.rows.length < 1500) expect(l.counts.open).toBe(l.rows.length);
    else expect(l.counts.open).toBeGreaterThanOrEqual(1500);
  }
  expect(list.sources).toEqual(online.sources);
  expect(list.counts.open).toBe(online.counts.open + supplier.counts.open);
  expect((await request.get('/api/inbound-issues/list?view=open&from=stores', { headers: PH })).status()).toBe(400);
  // One supplier's cases are picked by the SERVER (before its row limit), by the name on the card,
  // and the picker's names come from the server too.
  const mine = await (await request.get(`/api/inbound-issues/list?view=open&from=supplier&sup=${encodeURIComponent(STORE)}`, { headers: PH })).json();
  expect(mine.rows.length).toBeGreaterThanOrEqual(1);
  expect(mine.rows.every((x) => x.case_supplier === STORE)).toBe(true);
  expect(mine.rows.some((x) => x.id === supplierCaseId)).toBe(true);
  expect(mine.suppliers).toContain(STORE);
  expect(supplier.suppliers).toContain(STORE);
  expect(new Set(supplier.rows.map((x) => x.case_supplier)).size).toBeGreaterThanOrEqual(new Set(mine.rows.map((x) => x.case_supplier)).size);
  const nobody = await (await request.get('/api/inbound-issues/list?view=open&from=supplier&sup=E2E%20No%20Such%20Supplier', { headers: PH })).json();
  expect(nobody.rows).toEqual([]);
  expect(nobody.suppliers).toContain(STORE);                                   // the picker still offers the real ones
  expect(list.suppliers).toEqual([]);                                          // no picker on All
  // The search is done by the server too (before its row limit): by a SKU that is only on a report's
  // rows, by a word of the note, by the problem's name; a term nothing has returns nothing, and a
  // pile stays a pile.
  const find = async (term, more = '') => (await (await request.get(`/api/inbound-issues/list?view=all&days=all&q=${encodeURIComponent(term)}${more}`, { headers: PH })).json()).rows.map((x) => x.id);
  expect(await find('dh8010-100')).toContain(caseId);
  expect(await find('RE-TAPED')).toContain(caseId);
  expect(await find(STORE)).toEqual(expect.arrayContaining([caseId, supplierCaseId]));
  expect(await find(STORE, '&from=online')).not.toContain(supplierCaseId);
  expect((await find('manifest doesn’t match')).length).toBeGreaterThanOrEqual(2);      // by the problem's name
  expect(await find(`e2e-no-such-term-${stamp}`)).toEqual([]);
  // Two suppliers whose (long) names differ only at the very end are two suppliers.
  const LONG = `${STORE} ${'x'.repeat(130)}`;
  const twins = await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by)
                         VALUES ('shipment', 'damaged', 'e2e twin', $1, 'report', 'E2E MR Brent'), ('shipment', 'damaged', 'e2e twin', $2, 'report', 'E2E MR Brent') RETURNING id`, [`${LONG} East`, `${LONG} West`]);
  try {
    const east = await (await request.get(`/api/inbound-issues/list?view=open&from=supplier&sup=${encodeURIComponent(`${LONG} East`)}`, { headers: PH })).json();
    expect(east.rows.map((x) => Number(x.id))).toEqual([Number(twins[0].id)]);
    expect(east.rows[0].case_supplier).toBe(`${LONG} East`);
    expect(east.suppliers).toEqual(expect.arrayContaining([`${LONG} East`, `${LONG} West`]));
  } finally {
    await q(`DELETE FROM inbound_issues WHERE id = ANY($1::bigint[])`, [twins.map((x) => x.id)]);
  }
  // At the list's limit (1,500 rows). 1,500 resolved ordinary cases, each under its own supplier, each
  // with one phrase in its Details; and ONE older manifest report with that phrase in its note.
  //   · the search finds the report: the page does not search an ordinary case's Details, so those
  //     1,500 newer cases must not fill the list in its place;
  //   · the supplier picker has every name, the last as well, also while the first is selected.
  // A long search is used WHOLE (never cut): a 125-character phrase, and one with an emoji sitting
  // across the 120th character, each find their own report and nothing that only shares a beginning.
  const HEAD120 = `e2elong${stamp} ${'k'.repeat(120)}`.slice(0, 119);
  const mkNote = async (note) => (await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by, status, resolved_at, outcome, expected_count, received_count, manifest)
      VALUES ('shipment', 'manifest', 'long note', $1, 'manifest', 'E2E MR Brent', 'resolved', now(), 'found', 2, 1, $2::jsonb) RETURNING id`,
    [STORE, JSON.stringify({ origin: 'supplier', store: STORE, note, lines: [] })]))[0].id;
  const west = await mkNote(`${HEAD120}x West`); const east = await mkNote(`${HEAD120}x East`); const box = await mkNote(`${HEAD120}📦 received`);
  // Letter case the browser's way: "ß" is "SS" in capitals (and "ﬃ" is "FFI"), whichever way it is typed.
  const street = await mkNote(`left at Straße${stamp} oﬃce`);
  try {
    for (const term of [`Straße${stamp}`, `STRASSE${stamp}`, `strasse${stamp}`, `straße${stamp} OFFICE`, `Strasse${stamp} oﬃce`]) {
      const got = (await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&q=${encodeURIComponent(term)}`, { headers: PH })).json()).rows.map((x) => Number(x.id));
      expect(got, term).toEqual([Number(street)]);
    }
    expect((await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&q=${encodeURIComponent(`Strase${stamp}`)}`, { headers: PH })).json()).rows).toEqual([]);
  } finally { await q(`DELETE FROM inbound_issues WHERE id = $1`, [street]); }
  try {
    const ids = async (term) => (await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&q=${encodeURIComponent(term)}`, { headers: PH })).json()).rows.map((x) => Number(x.id));
    expect(await ids(`${HEAD120}x East`)).toEqual([Number(east)]);
    expect(await ids(`${HEAD120}📦 received`)).toEqual([Number(box)]);
    expect(await ids(`${HEAD120}x North`)).toEqual([]);
    expect((await request.get(`/api/inbound-issues/list?view=resolved&q=${'z'.repeat(1001)}`, { headers: PH })).status()).toBe(400);
  } finally {
    await q(`DELETE FROM inbound_issues WHERE id = ANY($1::bigint[])`, [[west, east, box]]);
  }
  const MANY = `zzz E2E MR Many ${stamp}`; const PHRASE = `e2ephrase${stamp}`;
  const [old2] = await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by, status, resolved_at, outcome, expected_count, received_count, manifest)
                          VALUES ('shipment', 'manifest', 'older report', $1, 'manifest', 'E2E MR Brent', 'resolved', now() - interval '2 days', 'found', 2, 1, $2::jsonb) RETURNING id`,
    [STORE, JSON.stringify({ origin: 'supplier', store: STORE, note: `the ${PHRASE} is here`, lines: [] })]);
  await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by, status, resolved_at, outcome)
           SELECT 'shipment', 'damaged', 'only in details: ' || $2, $1 || ' ' || lpad(g::text, 4, '0'), 'report', 'E2E MR Brent', 'resolved', now(), 'found' FROM generate_series(1, 1500) g`, [MANY, PHRASE]);
  try {
    const hit = await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&q=${PHRASE}`, { headers: PH })).json();
    expect(hit.rows.map((x) => Number(x.id))).toEqual([Number(old2.id)]);
    const first = await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&from=supplier&sup=${encodeURIComponent(`${MANY} 0001`)}`, { headers: PH })).json();
    expect(first.rows).toHaveLength(1);
    expect(first.suppliers).toContain(`${MANY} 1500`);
    expect(first.suppliers.filter((n) => n.startsWith(MANY))).toHaveLength(1500);
    const last = await (await request.get(`/api/inbound-issues/list?view=resolved&days=all&from=supplier&sup=${encodeURIComponent(`${MANY} 1500`)}`, { headers: PH })).json();
    expect(last.rows.map((x) => x.case_supplier)).toEqual([`${MANY} 1500`]);
  } finally {
    await q(`DELETE FROM inbound_issues WHERE supplier LIKE $1`, [`${MANY} %`]);
    await q(`DELETE FROM inbound_issues WHERE id = $1`, [old2.id]);
  }
  // New: the urgent ones (manifest / online order) come first on the server, before its row limit —
  // ahead of an ORDINARY case that is a year older (oldest-first alone would put that one on top).
  const [old] = await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by, created_at)
                         VALUES ('shipment', 'damaged', 'e2e older ordinary case', $1, 'report', 'E2E MR Brent', now() - interval '365 days') RETURNING id`, [STORE]);
  for (const from of ['', '&from=supplier']) {
    const l = await (await request.get(`/api/inbound-issues/list?view=open${from}`, { headers: PH })).json();
    const ids = l.rows.map((x) => Number(x.id));
    expect(ids).toContain(Number(old.id));
    expect(ids.indexOf(supplierCaseId)).toBeLessThan(ids.indexOf(Number(old.id)));
    const urgent = l.rows.map((x) => ['manifest', 'online_order'].includes(x.type));
    expect(urgent.lastIndexOf(true)).toBeLessThan(urgent.indexOf(false));
  }
  expect((await request.post('/api/inbound-issues/action', { headers: WH, data: { id: caseId, action: 'claim' } })).status()).toBe(403);

  const take = await request.post('/api/inbound-issues/action', { headers: PH, data: { id: caseId, action: 'claim' } });
  expect(take.ok(), await take.text()).toBeTruthy();
  list = await (await request.get('/api/inbound-issues/list?view=in_progress', { headers: PH })).json();
  expect(list.rows.find((x) => x.id === caseId)).toMatchObject({ status: 'in_progress', owner: PH_USER.name });
  // It is also a normal case on Inbound Issues, with its history.
  const one = await (await request.get(`/api/inbound-issues/get?id=${caseId}`, { headers: PH })).json();
  expect(one.row.events.map((e) => e.action)).toEqual(expect.arrayContaining(['reported']));
  // The untaken one counts on the home badge.
  const counts = await (await request.get('/api/items/pending-counts', { headers: PH })).json();
  expect((counts.counts || counts).manifest_reports_new).toBeGreaterThanOrEqual(1);
});

test('the page shows the report, and the form says what is missing', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/manifest-reports?id=${caseId}`);          // the old page's link: it lands on Inbound Issues
  await expect(page).toHaveURL(new RegExp(`/inbound-issues\\?id=${caseId}$`));
  const card = page.locator(`#case-${caseId}`);
  await expect(card).toContainText('SHORT by 2');
  await expect(card).toContainText(STORE);
  await expect(card).toContainText('W123456');
  await expect(card.locator('.mr-lines tbody tr')).toHaveCount(2);
  await expect(card.getByRole('button', { name: 'Open the photo: The boxes' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Open the photo: The manifest' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: /Take it/ })).toHaveCount(0);   // the warehouse reports, PH takes

  await page.getByRole('button', { name: '+ Report a manifest discrepancy' }).click();
  const form = page.getByRole('dialog', { name: 'Report a manifest discrepancy' });
  await form.getByRole('button', { name: 'Send to the PH team' }).click();
  await expect(form.locator('.error')).toContainText('Which store');
  await form.getByPlaceholder(/Foot Locker/).fill(STORE);
  await form.getByLabel('Pairs the manifest lists').fill('4');
  await form.getByLabel('Pairs in the box').fill('2');
  await expect(form.locator('.mr-gap')).toHaveText('SHORT by 2');
  await form.getByRole('button', { name: 'Send to the PH team' }).click();
  await expect(form.locator('.error')).toContainText('photo of the shipping label');
  // The carton is gone: said out loud, and the next thing asked for is the boxes.
  await form.getByLabel(/carton is already thrown away/).check();
  await form.getByRole('button', { name: 'Send to the PH team' }).click();
  await expect(form.locator('.error')).toContainText('photo of the boxes');
  // The open form survives a refresh (it is in the URL).
  expect(page.url()).toContain('new=1');
});

test('supplier orders and online orders are two piles on the one page', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/inbound-issues?view=all&days=all&q=${encodeURIComponent(STORE)}`);
  // All: both on screen, each under its own heading.
  await expect(page.locator(`[data-pile="online"] #case-${caseId}`)).toHaveCount(1);
  await expect(page.locator(`[data-pile="supplier"] #case-${supplierCaseId}`)).toHaveCount(1);
  await expect(page.locator(`[data-pile="supplier"] #case-${caseId}`)).toHaveCount(0);
  await expect(page.locator(`#case-${caseId} .ii-src`)).toHaveText('Online order');
  await expect(page.locator(`#case-${supplierCaseId} .ii-src`)).toHaveText('Supplier order');
  // One pile at a time; the choice is in the URL.
  await page.getByRole('tab', { name: /^Online orders/ }).click();
  await expect(page.locator(`#case-${caseId}`)).toBeVisible();
  await expect(page.locator(`#case-${supplierCaseId}`)).toHaveCount(0);
  expect(page.url()).toContain('from=online');
  await page.getByRole('tab', { name: /^Supplier orders/ }).click();
  await expect(page.locator(`#case-${supplierCaseId}`)).toBeVisible();
  await expect(page.locator(`#case-${caseId}`)).toHaveCount(0);
  // One supplier at a time.
  await page.getByLabel('Supplier', { exact: true }).selectOption(STORE);
  await expect(page.locator(`#case-${supplierCaseId}`)).toBeVisible();
  expect(page.url()).toContain('sup=');
  // The Manifest Discrepancies card is gone from the home; Inbound Issues is the one way in.
  await page.goto('/ph');
  await expect(page.getByText('Inbound Issues', { exact: true }).first()).toBeVisible();
  // …and its card says how many of the untaken ones are urgent (the supplier report is untaken).
  await expect(page.locator('.home-card').filter({ has: page.getByText('Inbound Issues', { exact: true }) }).first()).toContainText('Urgent');
  await expect(page.getByText('Manifest Discrepancies', { exact: true })).toHaveCount(0);
});

// The pure rules of the one page: a card never crosses the piles, old links, the supplier's name.
test('cards stay on their own pile; old links land where their cases are; a report is filed under its own supplier', () => {
  const mk = (id, order_source, status = 'open') => ({ id, type: 'manifest', scope: 'shipment', status, order_source, expected_count: 2, received_count: 1,
    supplier: 'Acme', manifest: { origin: order_source, store: 'Acme', orderNumber: '42', orderTyped: true } });
  const other = { id: 5, type: 'damaged', scope: 'shipment', status: 'open', order_source: 'supplier', supplier: 'Acme' };
  // Same name, same order #, both piles: two supplier parcels are one card, the online one is its own.
  const cards = issueCards([other, mk(1, 'supplier'), mk(2, 'online'), mk(3, 'supplier')], false);
  expect(cards.map((g) => g.rows.map((r) => r.id))).toEqual([[5], [1, 3], [2]]);
  expect(cards.every((g) => new Set(g.rows.map((r) => r.order_source)).size === 1)).toBe(true);
  // New tab: the urgent ones first; an ordinary case is never pulled into a card.
  expect(issueCards([other, mk(1, 'supplier'), mk(2, 'online'), mk(3, 'supplier')], true).map((g) => g.rows.map((r) => r.id))).toEqual([[1, 3], [2], [5]]);

  expect(movedManifestUrl('/manifest-reports', '?id=12')).toBe('/inbound-issues?id=12');
  expect(movedManifestUrl('/ph/manifest-reports', '?new=1')).toBe('/ph/inbound-issues?new=1');
  // "Being worked" was In progress + Waiting: All holds both. Old views keep the old 90 days.
  expect(movedManifestUrl('/ph/manifest-reports', '?view=working&q=Kohls')).toBe('/ph/inbound-issues?view=all&days=90&q=Kohls');
  expect(movedManifestUrl('/manifest-reports', '?view=resolved')).toBe('/inbound-issues?view=resolved&days=90');
  expect(movedManifestUrl('/manifest-reports', '?view=open')).toBe('/inbound-issues');

  // The picker's name is the card's: the report's own supplier, not the batch it was received as.
  expect(caseSupplier({ supplier: 'Joey', manifest: { origin: 'supplier', store: 'Andrew' } })).toBe('Andrew');
  expect(caseSupplier({ supplier: 'Joey' })).toBe('Joey');
});

test('a chosen supplier with no case shows nothing (never the others); search reads the report rows; one claim per parcel whichever Take is first', async ({ page }) => {
  const mk = (id, supplier, over = {}) => ({ id, type: 'manifest', scope: 'shipment', status: 'open', order_source: 'supplier', expected_count: 2, received_count: 1,
    supplier, tracking_number: `1ZMOCK${id}`, created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [],
    description: 'The manifest in the parcel lists 2 pairs; 1 in the box (SHORT by 1).\nZZ9999-001 · size 9: manifest 2, in the box 1\nNote: box was re-taped twice',
    manifest: { origin: 'supplier', store: supplier, orderNumber: 'S-1', orderTyped: true, lines: [{ shoe: 'ZZ9999-001', size: '9', listed: 2, got: 1 }], note: 'box was re-taped twice', boxPhotos: [], manifestPhotos: [], labelPhotos: [] }, ...over });
  // Joey's report was received as a batch recorded under Andrew: it is still Joey's.
  let rows = [mk(9401, 'Joey'), mk(9402, 'Joey'), mk(9403, 'Joey', { supplier: 'Andrew', manifest: { ...mk(0, 'Joey').manifest, orderNumber: 'S-2' } })];
  const claims = []; let refuse = 0;
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows, counts: { open: rows.length }, sources: { supplier: rows.length, online: 0 }, canWork: true, me: PH_USER.uid, assignees: [] } }));
  await page.route('**/api/inbound-issues/action', async (route) => {
    const { id } = route.request().postDataJSON(); claims.push(id);
    await new Promise((done) => setTimeout(done, 600));
    if (id === refuse) {
      rows = rows.map((r) => (r.id === id ? { ...r, status: 'in_progress', owner: 'E2E Other' } : r));
      return route.fulfill({ status: 409, json: { ok: false, error: `E2E Ruby already took #${id}.` } });
    }
    rows = rows.map((r) => (r.id === id ? { ...r, status: 'in_progress', owner: PH_USER.name } : r));
    return route.fulfill({ json: { ok: true, row: { id } } });
  });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);

  // A bookmark for Andrew, who has no case here: an empty list, Andrew still chosen, nothing to export.
  await page.goto('/ph/inbound-issues?view=open&from=supplier&sup=Andrew');
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue('Andrew');
  await expect(page.getByText('No cases for Andrew on this tab.')).toBeVisible();
  await expect(page.locator('.ii-case, .mr-parcel')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /CSV/ })).toBeDisabled();
  // Joey: all three, the one received under Andrew's batch included.
  await page.getByLabel('Supplier', { exact: true }).selectOption('Joey');
  await expect(page.locator('#case-9401, #case-9402, #case-9403')).toHaveCount(3);

  // Search by a SKU that is only on the report's rows, and by a word of its note.
  await page.getByLabel('Search').fill('zz9999');
  await expect(page.locator('#case-9401')).toBeVisible();
  await page.getByLabel('Search').fill('re-taped twice');
  await expect(page.locator('#case-9401')).toBeVisible();
  await page.getByLabel('Search').fill('no such words');
  await expect(page.locator('#case-9401')).toHaveCount(0);
  await page.getByLabel('Search').fill('');

  // A single Take is in flight: Take all is off, and when it is back on it asks only for the other parcel.
  const group = page.locator('.mr-group').filter({ has: page.locator('#case-9401') });
  await group.locator('#case-9401').getByRole('button', { name: '✋ Take it' }).click();
  await expect(group.getByRole('button', { name: '✋ Take all 2' })).toBeDisabled();
  await group.getByRole('button', { name: '✋ Take all 2' }).click({ force: true }).catch(() => {});
  await expect(page.getByRole('status')).toContainText('#9401 is yours.');
  await expect(page.locator('#case-9403').getByRole('button', { name: '✋ Take it' })).toBeEnabled();
  expect(claims).toEqual([9401]);
  await expect(group.getByRole('button', { name: /Take all/ })).toHaveCount(0);       // one untaken parcel left: no "all"

  // Somebody else took #9402 first: the list is read again BEFORE Take is back on (it shows the owner),
  // the refusal is said by number on its own line, and the earlier "yours" line is gone.
  refuse = 9402;
  await page.locator('#case-9402').getByRole('button', { name: '✋ Take it' }).click();
  await expect(page.getByRole('alert')).toHaveText('Not taken — #9402: E2E Ruby already took #9402.');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.locator('#case-9402')).toContainText('E2E Other');
  await expect(page.locator('#case-9402').getByRole('button', { name: '✋ Take it' })).toHaveCount(0);
  expect(claims).toEqual([9401, 9402]);
  // The claim copied for the supplier, and the CSV, name the supplier on the card: Joey, not the batch's Andrew.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#case-9403').getByRole('button', { name: 'Copy for supplier' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Supplier: Joey');
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /CSV/ }).click()]);
  const csv = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  expect(csv.split('\n')[0]).toContain('Order type');
  expect(csv).toContain('Supplier order');
  expect(csv.match(/Joey/g).length).toBeGreaterThanOrEqual(3);                 // three cases, each under Joey
  expect(csv).not.toContain('Andrew');
});

test('a slip from one store in a parcel on file under another store: the card says both', async ({ page }) => {
  const base = { type: 'manifest', scope: 'shipment', status: 'open', order_source: 'online', expected_count: 2, received_count: 1, supplier: 'Kohls',
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [], online_order_id: 7, online_store: 'Nike', online_order_number: 'N-42' };
  const rows = [
    { ...base, id: 9501, tracking_number: '1ZMOCK9501', manifest: { origin: 'online', store: 'Kohls', orderNumber: 'N-42', orderStore: 'Nike', lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } },
    { ...base, id: 9503, tracking_number: '1ZMOCK9503', manifest: { origin: 'online', store: 'Kohls', orderNumber: 'n-42', lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } },
    { ...base, id: 9502, tracking_number: '1ZMOCK9502', supplier: 'Nike', manifest: { origin: 'online', store: 'Nike', orderNumber: 'n42', orderTyped: true, lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } },
  ];
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows, counts: { open: 2 }, sources: { supplier: 0, online: 2 }, canWork: true, me: PH_USER.uid, assignees: [] } }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?view=open');
  // The Kohls slip: its own store, and the order on file (Nike's) said apart. Two stores → two cards.
  const kohls = page.locator('#case-9501');
  await expect(kohls.locator('.ii-fact').filter({ hasText: 'Store' }).first()).toContainText('Kohls');
  await expect(kohls.locator('.ii-fact').filter({ hasText: 'Order on file for this parcel' })).toContainText('Nike #N-42');
  await expect(page.locator('.mr-group')).toHaveCount(0);
  // The number on the Kohls card came from Nike's order: said so, on the card and in the copied claim.
  await expect(kohls.locator('.ii-fact').filter({ hasText: "Order # (Nike's, on file)" })).toContainText('N-42');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await kohls.getByRole('button', { name: 'Copy for supplier' }).click();
  let copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Store: Kohls');
  expect(copied).toContain("Order # on file for this parcel (Nike's, not on the slip): N-42");
  expect(copied).not.toMatch(/^Order #: /m);
  // A number read off the Nike slip itself is plainly its own.
  await page.locator('#case-9502').getByRole('button', { name: 'Copy for supplier' }).click();
  copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Store: Nike');
  expect(copied).toMatch(/^Order #: n42$/m);
  // A report saved before the source of its number was recorded (neither orderTyped nor orderStore), on file
  // under Nike with the same number: nobody knows whose it is, and the copied claim says so.
  await page.locator('#case-9503').getByRole('button', { name: 'Copy for supplier' }).click();
  copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Store: Kohls');
  expect(copied).toContain("Order # (the same number is on Nike's order on file for this parcel — not confirmed on the slip): n-42");
  expect(copied).not.toMatch(/^Order #: /m);
  await expect(page.locator('#case-9503 .ii-fact').filter({ hasText: "Order # (may be Nike's)" })).toContainText('n-42');
  // The Nike slip says what the order on file says: nothing to repeat.
  await expect(page.locator('#case-9502').locator('.ii-fact').filter({ hasText: 'Order on file for this parcel' })).toHaveCount(0);
  await expect(page.locator('[data-pile="online"] .ii-case')).toHaveCount(3);
});

// A case is "online" only through its batch's link to an online order. Somebody removes the link
// on the Batch page: the open Inbound Issues page moves the case to Supplier orders by itself
// (pushed through `batches`, well inside the 60 s fallback read).
test('live: a case changes pile on the open page when its batch is unlinked from the online order', async ({ page }) => {
  const [oo] = await q(`INSERT INTO online_orders (store, order_number) VALUES ($1, $2) RETURNING id`, [`E2E MR Live ${stamp}`, `L${stamp}`]);
  const [b] = await q(`INSERT INTO batches (batch_code, status, kind, supplier_name, online_order_id) VALUES ($1, 'completed', 'receiving', $2, $3) RETURNING id`, [`E2E-MRL-${stamp}`, STORE, oo.id]);
  const [c] = await q(`INSERT INTO inbound_issues (scope, type, description, supplier, batch_id, source, reported_by)
                       VALUES ('shipment', 'damaged', 'e2e live pile', $1, $2, 'report', 'E2E MR Brent') RETURNING id`, [STORE, b.id]);
  try {
    await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
      [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
    await page.goto(`/ph/inbound-issues?view=open&q=E2E-MRL-${stamp}`);          // found by its batch code
    await expect(page.locator(`[data-pile="online"] #case-${c.id}`)).toHaveCount(1, { timeout: 30_000 });   // a cold server compiles first
    await expect(page.locator('.live-dot--live')).toBeVisible({ timeout: 10_000 });
    const before = await page.getByRole('tab', { name: /^Online orders/ }).innerText();
    await page.evaluate(() => { window.__sameLoad = true; });
    // Somebody is typing a note on it when the link is removed.
    await page.locator(`#case-${c.id}`).getByRole('button', { name: 'Note…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('textarea').fill('draft while the pile changes');

    await q(`UPDATE batches SET online_order_id = NULL WHERE id = $1`, [b.id]);

    await expect(page.locator(`[data-pile="supplier"] #case-${c.id}`)).toHaveCount(1, { timeout: 8_000 });
    await expect(page.locator(`[data-pile="online"] #case-${c.id}`)).toHaveCount(0);
    await expect(page.locator(`#case-${c.id} .ii-src`)).toHaveText('Supplier order');
    await expect(page.getByRole('tab', { name: /^Online orders/ })).not.toHaveText(before);   // its count went down by one
    expect(await page.evaluate(() => window.__sameLoad)).toBe(true);                          // no reload: pushed
    // The case moved; the note being typed did not go anywhere. Linked again: it moves back, still there.
    await expect(dialog.locator('textarea')).toHaveValue('draft while the pile changes');
    await q(`UPDATE batches SET online_order_id = $2 WHERE id = $1`, [b.id, oo.id]);
    await expect(page.locator(`[data-pile="online"] #case-${c.id}`)).toHaveCount(1, { timeout: 8_000 });
    await expect(dialog.locator('textarea')).toHaveValue('draft while the pile changes');
    await dialog.getByRole('button', { name: 'Add note' }).click();
    await expect(dialog).toHaveCount(0);
    const notes = await q(`SELECT detail FROM inbound_issue_events WHERE issue_id = $1 AND action = 'note'`, [c.id]);
    expect(notes).toHaveLength(1);
    expect(notes[0].detail).toContain('draft while the pile changes');
  } finally {
    await q(`DELETE FROM inbound_issue_events WHERE issue_id = $1`, [c.id]);
    await q(`DELETE FROM inbound_issues WHERE id = $1`, [c.id]);
    await q(`DELETE FROM batches WHERE id = $1`, [b.id]);
    await q(`DELETE FROM online_orders WHERE id = $1`, [oo.id]);
  }
});

test('the PH team has its own copy of the page', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto('/ph/inbound-issues?view=in_progress');
  await expect(page.locator(`#case-${caseId}`)).toContainText('SHORT by 2');
});

// Owner, 2026-12-04: "some inbounds have the same order number, from the same supplier —
// consolidate them into one card". An order that comes as several parcels is a case per
// parcel; the page shows them as one card. The cases themselves stay separate.
test('grouping: same order # AND same store go together; anything less stands alone', () => {
  const r = (id, store, orderNumber, more = {}) => ({ id, type: 'manifest', status: 'open', expected_count: 4, received_count: 2, manifest: { store, orderNumber }, ...more });
  const groups = groupManifestReports([
    r(3, 'foot  locker', 'w777001'),                // newest first, as the page lists them
    r(1, 'Foot Locker', 'W-777 001'),
    r(2, 'Shoe Palace', 'W777001'),                 // same number, another store: not the same order
    r(4, 'Foot Locker', ''),                        // no order #: the store alone proves nothing
    r(5, 'Foot Locker', ''),
    { id: 6, type: 'online_order', status: 'in_progress', expected_count: 4, received_count: 2, online_store: 'Foot Locker', online_order_number: 'W777001' },
  ]);
  expect(groups.map((g) => g.rows.map((x) => x.id))).toEqual([[1, 3, 6], [2], [4], [5]]);   // typed differently, still one order; oldest first inside
  expect(groups[0]).toMatchObject({ store: 'Foot Locker', orderNumber: 'W-777 001' });
  // The same store however it was typed; never two different stores (any alphabet).
  const ids = (list) => groupManifestReports(list).map((g) => g.rows.map((x) => x.id));
  expect(ids([r(1, 'Macy’s', 'A1'), r(2, 'Macys', 'A1'), r(3, 'MACY\'S ', 'a-1')])).toEqual([[1, 2, 3]]);
  expect(ids([r(1, 'Foot Locker', 'W-123'), r(2, 'FootLocker', 'w123'), r(3, 'Finish Line', 'W123')])).toEqual([[1, 2], [3]]);
  expect(ids([r(1, 'Nike 東京', 'A1'), r(2, 'Nike 大阪', 'A1')])).toEqual([[1], [2]]);
  expect(ids([r(1, '東京', 'A1'), r(2, '大阪', 'A1'), r(3, '!!', 'A1'), r(4, '??', 'A1')])).toEqual([[1], [2], [3], [4]]);   // no letters left = no key
  // Symbols are dropped, never spelled out; case is folded. On the store AND on the order #.
  expect(ids([r(1, 'Nike™', 'A-1'), r(2, 'Nike', 'A1'), r(3, 'NIKE®', 'a1')])).toEqual([[1, 2, 3]]);
  expect(ids([r(1, '™', 'A1'), r(2, 'TM', 'A1')])).toEqual([[1], [2]]);
  expect(ids([r(1, 'Straße', 'A1'), r(2, 'STRAẞE', 'A1'), r(3, 'strasse', 'A1')])).toEqual([[1, 2, 3]]);
  expect(ids([r(1, 'Nike', 'Ord™1'), r(2, 'Nike', 'ORD1'), r(3, 'Nike', '™'), r(4, 'Nike', 'TM')])).toEqual([[1, 2], [3], [4]]);
  // An accent is part of the letter (kept); case is not. On the store AND on the order #.
  expect(ids([r(1, 'Nike', 'Aǰ1'), r(2, 'Nike', 'Aj1'), r(3, 'Nike', 'AJ1')])).toEqual([[1], [2, 3]]);
  expect(ids([r(1, 'Nike', 'Μαΐου'), r(2, 'Nike', 'Μαΐου'.toUpperCase()), r(3, 'Nike', 'Μαιου')])).toEqual([[1, 2], [3]]);
  expect(ids([r(1, 'Μαΐου', 'A1'), r(2, 'Μαΐου'.toUpperCase(), 'A1'), r(3, 'Μαιου', 'A1'), r(4, 'Café', 'A1'), r(5, 'CAFÉ', 'a1'), r(6, 'Cafe', 'A1')])).toEqual([[1, 2], [3], [4, 5], [6]]);
  // Store and order # come as ONE pair from one source: a hand report of Kohls with no order #
  // of its own never borrows the number of a Nike order its parcel happens to be linked to.
  const linked = (id, store, more) => ({ id, type: 'manifest', status: 'open', expected_count: 2, received_count: 1, manifest: { store, orderNumber: '' }, ...more });
  expect(reportIdentity(linked(1, 'Kohls', { online_store: 'Nike', online_order_number: 'A1' }))).toBeNull();
  expect(ids([linked(1, 'Kohls', { online_store: 'Nike', online_order_number: 'A1' }), r(2, 'Kohls', 'A1')])).toEqual([[1], [2]]);
  // …while a linked order of the SAME store still supplies the missing number, and an app find groups on its own pair.
  expect(ids([linked(1, 'kohl’s', { online_store: 'Kohls', online_order_number: 'A-1' }), r(2, 'Kohls', 'A1'),
    { id: 3, type: 'online_order', status: 'open', supplier: 'Some Supplier', online_store: 'KOHLS', online_order_number: 'a1' }])).toEqual([[1, 2, 3]]);
  // An emoji is a symbol with a mark riding on it (U+FE0F): both go, on either field.
  expect(ids([r(1, 'Nike™️', 'A1'), r(2, 'Nike', 'A1'), r(3, 'Nike❤️', 'A❤️1')])).toEqual([[1, 2, 3]]);
  expect(ids([r(1, 'Nike', '❤️'), r(2, 'Nike', '⭐️'), r(3, '❤️', 'A1'), r(4, '☀️', 'A1')])).toEqual([[1], [2], [3], [4]]);
  // The saved number came from the order on file, whose store is another one: no pair.
  const filed = (id, store, orderStore) => ({ id, type: 'manifest', status: 'open', expected_count: 2, received_count: 1, manifest: { store, orderNumber: 'A1', orderStore } });
  expect(reportIdentity(filed(1, 'Kohls', 'Nike'))).toBeNull();
  expect(ids([filed(1, 'Kohls', 'Nike'), r(2, 'Kohls', 'A1'), r(3, 'Nike', 'A1')])).toEqual([[1], [2], [3]]);
  expect(ids([filed(1, 'kohl’s', 'KOHLS'), r(2, 'Kohls', 'A1')])).toEqual([[1, 2]]);
  // Saved before the report kept where its number came from: the linked order of ANOTHER store has
  // this very number, so it may have been taken from it. It stands alone; the real ones still group.
  const legacy = { id: 1, type: 'manifest', status: 'open', expected_count: 2, received_count: 1, manifest: { store: 'Kohls', orderNumber: 'A1' }, online_store: 'Nike', online_order_number: 'a-1' };
  expect(reportIdentity(legacy)).toBeNull();
  const three = groupManifestReports([legacy, r(2, 'Kohls', 'A1'), r(3, 'Kohls', 'A1')]);
  expect(three.map((g) => g.rows.map((x) => x.id))).toEqual([[1], [2, 3]]);
  expect(groupSummary(three[1].rows)).toMatchObject({ open: 2, listed: 8, got: 4 });        // #1 adds no pairs and no claim
  // …but a number the reporter READ OFF THE SLIP is the slip's, whatever the parcel is linked to.
  expect(ids([{ ...legacy, manifest: { ...legacy.manifest, orderTyped: true } }, r(2, 'Kohls', 'A1')])).toEqual([[1, 2]]);
  expect(ids([{ ...legacy, online_store: 'KOHLS' }, r(2, 'Kohls', 'A1')])).toEqual([[1, 2]]);   // linked to the same store: fine
  // Equal totals over several parcels is not "different pairs": one short and one over cancel out.
  expect(groupGapWords(4, 4)).toBe('same total — see each parcel');
  expect(groupGapWords(7, 4)).toBe('SHORT by 3 in total');
  expect(groupGapWords(4, 6)).toBe('2 EXTRA in total');
  // Hand reports each count their own parcel, so they add up.
  expect(groupSummary(groups[0].rows.slice(0, 2))).toMatchObject({ open: 2, working: 0, listed: 8, got: 4 });
  // A find of the app is counted against the whole order: adding it would count twice.
  expect(groupSummary(groups[0].rows)).toMatchObject({ open: 2, working: 1, listed: null, got: null });
});

test('two parcels of one order are ONE card, and PH takes both at once', async ({ page, request }) => {
  const send = async (tracking, orderNumber, listed, got) => {
    const r = await report(request, { origin: 'online', tracking, store: STORE, orderNumber, listed, got, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] });
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).row.id;
  };
  const a = await send(`1ZE2EMR${stamp}0002`, 'W-777 001', 4, 2);
  const b = await send(`1ZE2EMR${stamp}0003`, 'w777001', 3, 2);      // the same order, typed differently
  const c = await send(`1ZE2EMR${stamp}0004`, 'W888002', 2, 1);      // another order of the same store

  // Signed in as a PERSON (a uid): a shared login cannot own a case.
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto(`/ph/inbound-issues?view=open&q=${encodeURIComponent(STORE)}`);
  const group = page.locator('.mr-group').filter({ has: page.locator(`#case-${a}`) });
  await expect(group).toHaveCount(1);
  await expect(group.locator(`#case-${b}`)).toHaveCount(1);
  await expect(group.locator('.mr-parcel')).toHaveCount(2);
  await expect(group).toContainText('2 cases on this order');
  await expect(group.locator('.ii-head b').first()).toHaveText('Order #W-777 001');     // as the first report typed it
  await expect(group).toContainText('2 not taken');
  await expect(group.locator('.ii-title').first()).toContainText('manifests list 7 · in the boxes 4');
  await expect(group.locator('.ii-title').first()).toContainText('SHORT by 3 in total');
  // Each parcel keeps its own tracking number and its own way into its case.
  await expect(group.locator(`#case-${a}`)).toContainText(`1ZE2EMR${stamp}0002`);
  await expect(group.locator(`#case-${b}`)).toContainText(`1ZE2EMR${stamp}0003`);
  // Another order of the same store is its own card.
  await expect(page.locator(`#case-${c}`)).toHaveClass(/ii-case/);
  await expect(page.locator('.mr-group').filter({ has: page.locator(`#case-${c}`) })).toHaveCount(0);

  // On a phone the card and the parcels inside it fit: nothing runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.mr-group, .mr-group *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className}`));
  expect(wide).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });

  await group.getByRole('button', { name: '✋ Take all 2' }).click();
  await expect(page.getByRole('status')).toContainText(`#${a}, #${b} are yours`);
  const rows = await q(`SELECT id, status, owner FROM inbound_issues WHERE id = ANY($1::bigint[]) ORDER BY id`, [[a, b, c]]);
  expect(rows.map((x) => x.status)).toEqual(['in_progress', 'in_progress', 'open']);
  expect(rows.slice(0, 2).map((x) => x.owner)).toEqual([PH_USER.name, PH_USER.name]);
  // They moved to In progress, still as one card.
  await page.goto(`/ph/inbound-issues?view=in_progress&q=${encodeURIComponent(STORE)}`);
  const worked = page.locator('.mr-group').filter({ has: page.locator(`#case-${a}`) });
  await expect(worked.locator(`#case-${b}`)).toHaveCount(1);
  await expect(worked).toContainText('2 being worked');
});

// Somebody is typing a note on parcel A of a two-parcel order. Another worker takes parcel B (it leaves
// New, so A is alone now), then a third parcel of the order is reported (A is in a card again). The
// note dialog and its text survive both, and the note is saved once, on A.
test('a note being typed on one parcel survives the order card changing around it', async ({ page, request }) => {
  const OTHER = auth({ uid: 990204, username: 'e2e_mr_ph2', name: 'E2E MR Hy', role: 'ph_team' });
  const send = async (n) => {
    const r = await report(request, { origin: 'online', tracking: `1ZE2EMR${stamp}00${n}`, store: STORE, orderNumber: `NOTE-${stamp}`, listed: 2, got: 1, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] });
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).row.id;
  };
  const a = await send(31); const b = await send(32);
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto(`/ph/inbound-issues?view=open&q=NOTE-${stamp}`);
  const group = page.locator('.mr-group').filter({ has: page.locator(`#case-${a}`) });
  await expect(group.locator(`#case-${b}`)).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator('.live-dot--live')).toBeVisible({ timeout: 10_000 });
  await page.locator(`#case-${a}`).getByRole('button', { name: 'Note…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('textarea').fill('draft for parcel A');

  // B is taken by somebody else: it leaves New, and A stands alone.
  expect((await request.post('/api/inbound-issues/action', { headers: OTHER, data: { id: b, action: 'claim' } })).ok()).toBeTruthy();
  await expect(page.locator(`#case-${b}`)).toHaveCount(0, { timeout: 8_000 });
  await expect(page.locator('.mr-group')).toHaveCount(0);
  await expect(dialog.locator('textarea')).toHaveValue('draft for parcel A');
  // A third parcel of the order is reported: A is inside an order card again.
  const c = await send(33);
  await expect(page.locator('.mr-group').filter({ has: page.locator(`#case-${a}`) }).locator(`#case-${c}`)).toHaveCount(1, { timeout: 8_000 });
  await expect(dialog.locator('textarea')).toHaveValue('draft for parcel A');

  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect(dialog).toHaveCount(0);
  const notes = await q(`SELECT issue_id, detail FROM inbound_issue_events WHERE issue_id = ANY($1::bigint[]) AND action = 'note'`, [[a, b, c]]);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ issue_id: String(a), detail: expect.stringContaining('draft for parcel A') });
});

// A hand report filed with no order # gets one when its tracking number is matched to an online order
// of the same store (its card is then that order's). Somebody is typing on it when that happens, and
// when the match is removed again; and when the case leaves the tab altogether.
test('a dialog open on a case survives the parcel being matched to an order, unmatched, and taken by somebody else', async ({ page, request }) => {
  const OTHER = auth({ uid: 990204, username: 'e2e_mr_ph2', name: 'E2E MR Hy', role: 'ph_team' });
  const T = `1ZE2EMR${stamp}0041`;
  let r = await report(request, { origin: 'online', tracking: T, store: STORE, listed: 2, got: 1, labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] });
  expect(r.ok(), await r.text()).toBeTruthy();
  const id = (await r.json()).row.id;
  let oo;
  try {
    await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
      [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
    await page.goto(`/ph/inbound-issues?view=open&q=${T}`);
    await expect(page.locator(`#case-${id}`)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.live-dot--live')).toBeVisible({ timeout: 10_000 });
    await page.locator(`#case-${id}`).getByRole('button', { name: 'Note…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('textarea').fill('counted twice');

    // The tracking number is recorded on an online order of the same store: the card now names that order.
    [oo] = await q(`INSERT INTO online_orders (store, order_number, tracking_number) VALUES ($1, $2, $3) RETURNING id`, [STORE, `M${stamp}`, T]);
    await expect(page.locator(`#case-${id}`)).toContainText(`M${stamp}`, { timeout: 8_000 });
    await expect(dialog.locator('textarea')).toHaveValue('counted twice');
    // …and taken off it again.
    await q(`DELETE FROM online_orders WHERE id = $1`, [oo.id]); oo = null;
    await expect(page.locator(`#case-${id}`)).not.toContainText(`M${stamp}`, { timeout: 8_000 });
    await expect(dialog.locator('textarea')).toHaveValue('counted twice');
    // Somebody else takes the case: it is no longer on New at all. The note is still being written.
    expect((await request.post('/api/inbound-issues/action', { headers: OTHER, data: { id, action: 'claim' } })).ok()).toBeTruthy();
    await expect(page.locator(`#case-${id}`)).toHaveCount(0, { timeout: 8_000 });
    await expect(dialog.locator('textarea')).toHaveValue('counted twice');

    await dialog.getByRole('button', { name: 'Add note' }).click();
    await expect(dialog).toHaveCount(0);
    const notes = await q(`SELECT detail FROM inbound_issue_events WHERE issue_id = $1 AND action = 'note'`, [id]);
    expect(notes).toHaveLength(1);
    expect(notes[0].detail).toContain('counted twice');
  } finally {
    if (oo) await q(`DELETE FROM online_orders WHERE id = $1`, [oo.id]);
  }
});

// "Job done?" confirms the job the worker was SHOWN. If PH replaced the job meanwhile, the old
// confirmation marks nothing; the open dialog shows the job as it is now.
test('job done: a confirmation of a job that was replaced marks nothing; the open dialog shows the new job', async ({ page, request }) => {
  const [c] = await q(`INSERT INTO inbound_issues (scope, type, description, supplier, source, reported_by, status, owner, owner_user_id, claimed_at,
                         warehouse_task, warehouse_task_by, warehouse_task_at)
                       VALUES ('shipment', 'damaged', 'e2e job done', $1, 'report', 'E2E MR Brent', 'in_progress', $2, $3, now(),
                         'Photograph the box', $2, now() - interval '1 hour') RETURNING id, warehouse_task_at`, [STORE, PH_USER.name, PH_USER.uid]);
  const id = Number(c.id);
  await loginAs(page, 'warehouse');
  await page.goto(`/inbound-issues?view=warehouse&q=${encodeURIComponent(STORE)}`);
  await expect(page.locator(`#case-${id}`)).toContainText('Photograph the box', { timeout: 30_000 });
  await expect(page.locator('.live-dot--live')).toBeVisible({ timeout: 10_000 });
  await page.locator(`#case-${id}`).getByRole('button', { name: '✓ Done' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Photograph the box');

  // PH replaces the job while the confirmation is open.
  const ask = await request.post('/api/inbound-issues/action', { headers: PH, data: { id, action: 'ask_warehouse', task: 'Ship the box back' } });
  expect(ask.ok(), await ask.text()).toBeTruthy();
  // A confirmation of the OLD job (what a stale screen would send) is refused and marks nothing.
  const stale = await request.post('/api/inbound-issues/action', { headers: WH, data: { id, action: 'warehouse_done', note: 'photo taken', taskAt: c.warehouse_task_at } });
  expect(stale.status()).toBe(409);
  expect((await stale.json()).error).toMatch(/job on this case changed/);
  expect((await q(`SELECT warehouse_task, warehouse_done_at FROM inbound_issues WHERE id = $1`, [id]))[0]).toMatchObject({ warehouse_task: 'Ship the box back', warehouse_done_at: null });
  // The open dialog now shows the job as it is; confirming THAT one completes it.
  await expect(dialog).toContainText('Ship the box back', { timeout: 8_000 });
  await expect(dialog).not.toContainText('Photograph the box');
  await dialog.getByRole('button', { name: 'Mark done' }).click();
  await expect(dialog).toHaveCount(0);
  const [after] = await q(`SELECT warehouse_task, warehouse_done_at FROM inbound_issues WHERE id = $1`, [id]);
  expect(after.warehouse_task).toBe('Ship the box back');
  expect(after.warehouse_done_at).not.toBeNull();
  expect(await q(`SELECT 1 FROM inbound_issue_events WHERE issue_id = $1 AND action = 'warehouse_done'`, [id])).toHaveLength(1);

  // A new job, its confirmation open — and PH RESOLVES the case first. The open dialog stops offering
  // "Mark done", and a confirmation sent anyway (the job's own time, still matching) marks nothing.
  expect((await request.post('/api/inbound-issues/action', { headers: PH, data: { id, action: 'ask_warehouse', task: 'Weigh the box' } })).ok()).toBeTruthy();
  await expect(page.locator(`#case-${id}`)).toContainText('Weigh the box', { timeout: 8_000 });
  await page.locator(`#case-${id}`).getByRole('button', { name: '✓ Done' }).click();
  await expect(dialog).toContainText('Weigh the box');
  const [job] = await q(`SELECT warehouse_task_at FROM inbound_issues WHERE id = $1`, [id]);
  const res = await request.post('/api/inbound-issues/action', { headers: PH, data: { id, action: 'resolve', outcome: 'found', note: 'e2e closed' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await expect(dialog).toContainText(`Case #${id} was resolved`, { timeout: 8_000 });
  await expect(dialog.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
  const late = await request.post('/api/inbound-issues/action', { headers: WH, data: { id, action: 'warehouse_done', note: 'weighed', taskAt: job.warehouse_task_at } });
  expect(late.status()).toBe(409);
  expect((await q(`SELECT warehouse_done_at FROM inbound_issues WHERE id = $1`, [id]))[0].warehouse_done_at).toBeNull();
  expect(await q(`SELECT 1 FROM inbound_issue_events WHERE issue_id = $1 AND action = 'warehouse_done'`, [id])).toHaveLength(1);   // still only the first
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
});

// "Mark done" on one case answers late. Meanwhile the list has caught up (the job shows as done, the
// dialog says so and is closed) and the worker is typing a note on ANOTHER case. The late answer
// closes nothing that was opened since.
test('a slow save on one case does not close a dialog opened meanwhile on another case', async ({ page }) => {
  const mk = (id, over = {}) => ({ id, type: 'damaged', scope: 'shipment', status: 'in_progress', order_source: 'supplier', supplier: 'Joey', tracking_number: `1ZMOCK${id}`,
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [], owner: PH_USER.name, owner_user_id: PH_USER.uid, ...over });
  let rows = [mk(9701, { warehouse_task: 'Weigh the box', warehouse_task_by: PH_USER.name, warehouse_task_at: new Date().toISOString() }), mk(9702)];
  const sent = []; const held = [];
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows, counts: { in_progress: 2 }, sources: { supplier: 2, online: 0 }, canWork: true, me: PH_USER.uid, assignees: [] } }));
  await page.route('**/api/inbound-issues/action', (route) => new Promise((done) => {
    const body = route.request().postDataJSON(); sent.push(body);
    held.push(() => done(route.fulfill({ json: { ok: true, row: mk(body.id) } })));
  }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?view=in_progress');
  await page.locator('#case-9701').getByRole('button', { name: '✓ Done' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Mark done' }).click();
  await expect.poll(() => held.length).toBe(1);                                // sent; its answer is held
  // The list catches up first (the job is done) and is read again: the dialog says so, and is closed.
  rows = [mk(9701, { warehouse_task: 'Weigh the box', warehouse_task_by: PH_USER.name, warehouse_task_at: rows[0].warehouse_task_at, warehouse_done_at: new Date().toISOString(), warehouse_done_by: 'E2E MR Brent' }), mk(9702)];
  await page.getByLabel('Search').fill('Joey');                               // a search re-reads the list
  await expect(page.getByRole('dialog')).toContainText('already marked done');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // A note on the OTHER case, being typed when the first answer arrives.
  await page.locator('#case-9702').getByRole('button', { name: 'Note…' }).click();
  const second = page.getByRole('dialog');
  await second.locator('textarea').fill('second case, still being typed');
  held[0]();
  await expect(page.getByRole('status')).toContainText('#9701');
  await expect(second.locator('textarea')).toHaveValue('second case, still being typed');
  await second.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => held.length).toBe(2);
  held[1]();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent.map((b) => [b.id, b.action])).toEqual([[9701, 'warehouse_done'], [9702, 'note']]);
  expect(sent[1].text).toBe('second case, still being typed');
});

// ＋ Photos: the photo is uploaded, then attached to the case. If the worker closes the dialog before
// the attach answers and it fails, the page still says so, with the case number; a retry attaches it once.
test('a photo that could not be saved on the case is said on the page even after the dialog is closed', async ({ page }) => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  let row = { id: 9601, type: 'damaged', scope: 'shipment', status: 'open', order_source: 'supplier', supplier: 'Joey', tracking_number: '1ZMOCK9601',
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [] };
  const attached = []; let fail = true; let n = 0; let answer;
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows: [row], counts: { open: 1 }, sources: { supplier: 1, online: 0 }, canWork: true, me: PH_USER.uid, assignees: [] } }));
  await page.route('**/api/inbound-issues/photo-sign', (route) => { n += 1; return route.fulfill({ json: { ok: true, uploadUrl: `https://uploads.e2e.test/put-${n}`, publicUrl: `https://example.com/e2e-mr-add-${n}.jpg` } }); });
  await page.route('https://uploads.e2e.test/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route('**/api/inbound-issues/action', (route) => new Promise((done) => {
    const body = route.request().postDataJSON();
    answer = () => {
      if (fail) return done(route.fulfill({ status: 500, json: { ok: false, error: 'Could not save that.' } }));
      attached.push(...body.photos); row = { ...row, photos: [...row.photos, ...body.photos] };
      return done(route.fulfill({ json: { ok: true, row } }));
    };
  }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?view=open');
  const add = async () => {
    answer = null;
    await page.locator('#case-9601').getByRole('button', { name: '＋ Photos' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add photos to #9601' });
    await dialog.locator('input[type=file]:not([capture])').setInputFiles({ name: 'box.png', mimeType: 'image/png', buffer: PNG });
    await expect.poll(() => typeof answer).toBe('function');                   // uploaded; the attach is waiting
    return dialog;
  };
  // Closed with Done while the attach is still out, and it fails.
  let dialog = await add();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  answer();
  await expect(page.getByRole('alert')).toContainText('Photo NOT added to #9601: Could not save that. The photo is not on the case');
  // Same through the backdrop.
  dialog = await add();
  await page.locator('.modal-overlay').click({ position: { x: 5, y: 5 } });
  await expect(dialog).toHaveCount(0);
  answer();
  await expect(page.getByRole('alert')).toContainText('Photo NOT added to #9601');
  expect(attached).toEqual([]);
  // The UPLOAD itself fails (first the signing, then the sending), each after the dialog was closed:
  // said on the page with the case number all the same; nothing is attached.
  for (const stage of ['sign', 'put']) {
    let let_go;
    await page.unroute('**/api/inbound-issues/photo-sign');
    await page.unroute('https://uploads.e2e.test/**');
    await page.route('**/api/inbound-issues/photo-sign', (route) => (stage === 'sign'
      ? new Promise((done) => { let_go = () => done(route.fulfill({ status: 500, json: { ok: false, error: 'Could not prepare the upload.' } })); })
      : route.fulfill({ json: { ok: true, uploadUrl: 'https://uploads.e2e.test/put-x', publicUrl: 'https://example.com/e2e-mr-add-x.jpg' } })));
    await page.route('https://uploads.e2e.test/**', (route) => new Promise((done) => { let_go = () => done(route.fulfill({ status: 403, body: '' })); }));
    await page.locator('#case-9601').getByRole('button', { name: '＋ Photos' }).click();
    dialog = page.getByRole('dialog', { name: 'Add photos to #9601' });
    await dialog.locator('input[type=file]:not([capture])').setInputFiles({ name: 'box.png', mimeType: 'image/png', buffer: PNG });
    await expect.poll(() => typeof let_go).toBe('function');
    await page.locator('.modal-overlay').click({ position: { x: 5, y: 5 } });
    await expect(dialog).toHaveCount(0);
    let_go();
    await expect(page.getByRole('alert')).toContainText(stage === 'sign' ? 'Photo NOT added to #9601: Could not prepare the upload.' : 'Photo NOT added to #9601: Upload failed (403)');
    expect(attached).toEqual([]);
  }
  await page.unroute('**/api/inbound-issues/photo-sign');
  await page.unroute('https://uploads.e2e.test/**');
  await page.route('**/api/inbound-issues/photo-sign', (route) => { n += 1; return route.fulfill({ json: { ok: true, uploadUrl: `https://uploads.e2e.test/put-${n}`, publicUrl: `https://example.com/e2e-mr-add-${n}.jpg` } }); });
  await page.route('https://uploads.e2e.test/**', (route) => route.fulfill({ status: 200, body: '' }));
  // Again, and this time it saves: the failure line goes, the case is named, the photo is on it once.
  fail = false;
  dialog = await add();
  answer();
  await expect(page.getByRole('status')).toContainText('Photo added to #9601.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  expect(attached).toHaveLength(1);
  await expect(page.locator('#case-9601 .ii-photo')).toHaveCount(1);
});

// The page against a list of its own (no database): what a Take all that half-fails says,
// that only one claim run is in flight at a time, and a long order # on a phone.
test('Take all: a parcel someone else took is named and stays named; one run at a time; a long order # fits a phone', async ({ page }) => {
  const LONG = 'W'.repeat(80);
  const row = (id, store, orderNumber, listed, got) => ({ id, type: 'manifest', scope: 'shipment', status: 'open', expected_count: listed, received_count: got,
    supplier: store, tracking_number: `1ZMOCK${id}`, created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [],
    manifest: { origin: 'online', store, orderNumber, lines: [{ shoe: 'DH8010-100', size: '9', listed, got }], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } });
  const rows = [row(9001, 'Macy’s', 'A-1', 2, 1), row(9002, 'Macys', 'a1', 2, 3), row(9003, 'Kohls', LONG, 2, 1), row(9004, 'Kohls', LONG, 2, 1)];
  const claims = []; let lists = 0;
  await page.route('**/api/inbound-issues/list?*', (route) => { lists += 1; return route.fulfill({ json: { ok: true, rows, counts: { open: 4, working: 0 }, canWork: true, me: PH_USER.uid } }); });
  await page.route('**/api/inbound-issues/action', async (route) => {
    const { id } = route.request().postDataJSON(); claims.push(id);
    await new Promise((done) => setTimeout(done, 600));
    if (id !== 9002) return route.fulfill({ status: 409, json: { ok: false, error: `E2E Ruby already took #${id}.` } });
    return route.fulfill({ json: { ok: true, row: { id } } });
  });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ph/inbound-issues?view=open');
  const A = page.locator('.mr-group').filter({ has: page.locator('#case-9001') });
  const B = page.locator('.mr-group').filter({ has: page.locator('#case-9003') });
  await expect(A.locator('#case-9002')).toHaveCount(1);                     // Macy’s = Macys, A-1 = a1
  await expect(B.locator('.ii-head b').first()).toHaveText(`Order #${LONG}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  // One parcel short, the other over, the same shoe: equal in total, and NOT "different pairs".
  await expect(A.locator('.ii-title').first()).toContainText('manifests list 4 · in the boxes 4');
  await expect(A.locator('.ii-title').first()).toContainText('same total — see each parcel');
  await expect(A.locator('.ii-title').first()).not.toContainText('different pairs');
  await expect(A.locator('#case-9001')).toContainText('SHORT by 1');
  await expect(A.locator('#case-9002')).toContainText('1 EXTRA');

  // While order A's claims are in flight, nothing else on the page can start a claim.
  await A.getByRole('button', { name: '✋ Take all 2' }).click();
  await expect(B.getByRole('button', { name: '✋ Take all 2' })).toBeDisabled();
  await expect(A.getByRole('button', { name: 'Taking…' })).toBeDisabled();
  for (const b of await page.getByRole('button', { name: '✋ Take it' }).all()) await expect(b).toBeDisabled();
  await B.getByRole('button', { name: '✋ Take all 2' }).click({ force: true }).catch(() => {});
  // Half of it failed: both halves are said, by number, with the reason.
  await expect(page.getByRole('alert')).toHaveText('Not taken — #9001: E2E Ruby already took #9001.');
  await expect(page.getByRole('status')).toContainText('#9002 is yours (order #A-1)');
  expect(claims).toEqual([9001, 9002]);
  // The list has been read again since (lists counted), and the failure is still on screen.
  await expect(B.getByRole('button', { name: '✋ Take all 2' })).toBeEnabled();
  expect(lists).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('alert')).toHaveText('Not taken — #9001: E2E Ruby already took #9001.');

  // Every claim of a run fails: no "yours" line, each failure named.
  await B.getByRole('button', { name: '✋ Take all 2' }).click();
  await expect(page.getByRole('alert')).toHaveText('Not taken — #9003: E2E Ruby already took #9003. · #9004: E2E Ruby already took #9004.');
  await expect(B.getByRole('button', { name: '✋ Take all 2' })).toBeEnabled();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(claims).toEqual([9001, 9002, 9003, 9004]);                          // each parcel asked for exactly once
});

test('Take all on a phone: the reader changes tab while it runs and stays there; a long order # in the result still fits', async ({ page }) => {
  const LONG = 'W'.repeat(80);
  const row = (id, status, orderNumber) => ({ id, type: 'manifest', scope: 'shipment', status, expected_count: 2, received_count: 1,
    supplier: 'Kohls', tracking_number: `1ZMOCK${id}`, created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [],
    owner: status === 'open' ? null : 'E2E MR Ruby', manifest: { origin: 'online', store: 'Kohls', orderNumber, lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } });
  const LISTS = { open: [row(9003, 'open', LONG), row(9004, 'open', LONG)], in_progress: [row(9100, 'in_progress', 'B-2')] };
  const asked = []; const claims = [];
  await page.route('**/api/inbound-issues/list?*', (route) => {
    const view = new URL(route.request().url()).searchParams.get('view'); asked.push(view);
    return route.fulfill({ json: { ok: true, rows: LISTS[view] || [], counts: { open: 2, working: 1 }, canWork: true, me: PH_USER.uid } });
  });
  await page.route('**/api/inbound-issues/action', async (route) => {
    claims.push(route.request().postDataJSON().id);
    await new Promise((done) => setTimeout(done, 700));
    return route.fulfill({ json: { ok: true, row: {} } });
  });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ph/inbound-issues?view=open');

  await page.getByRole('button', { name: '✋ Take all 2' }).click();
  // Mid-run (the first claim has not answered yet) the reader moves to Being worked.
  const mark = asked.length;
  await page.getByRole('tab', { name: /In progress/ }).click();
  await expect(page.locator('#case-9100')).toBeVisible();
  // The run finishes and reads the list again: the tab ON SCREEN, not the one it started on.
  await expect(page.getByRole('status')).toContainText(`#9003, #9004 are yours (order #${LONG})`);
  expect(claims).toEqual([9003, 9004]);
  await expect.poll(() => asked.at(-1)).toBe('in_progress');
  expect(asked.slice(mark)).not.toContain('open');                            // never the tab it started on
  await expect(page.getByRole('tab', { name: /In progress/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#case-9100')).toBeVisible();
  await expect(page.locator('#case-9003, #case-9004')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Take/ })).toHaveCount(0);
  // The 80-character order # is in the result line, and the page still does not scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('a report link that cannot be read: the page settles, says so, and the list and counts stay usable', async ({ page }) => {
  const one = { id: 9200, type: 'manifest', scope: 'shipment', status: 'open', expected_count: 2, received_count: 1, supplier: 'Kohls', tracking_number: '1ZMOCK9200',
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [], manifest: { origin: 'online', store: 'Kohls', orderNumber: 'C-3', lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } };
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows: [one], counts: { open: 1, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/inbound-issues/get?*', (route) => route.fulfill({ status: 404, json: { ok: false, error: 'No such case.' } }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?view=open&id=4242');
  await expect(page.locator('.error')).toContainText('Case #4242 could not be opened: No such case.');
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'New (1)' })).toBeVisible();          // the counts came with the list
  await expect(page.locator('#case-9200')).toHaveCount(0);                             // another case is not shown as #4242
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('#case-9200')).toBeVisible();
});

// The report handler fills a missing order # from the order on file for the tracking number.
// When the slip names another store, that parcel must not be filed under "slip store / that #".
test('a Kohls slip in a parcel whose tracking number is on a Nike order does not join the Kohls order of the same number', async ({ request }) => {
  const NIKE = `E2E MR Nike ${stamp}`; const ORDER = `E2EMRX${stamp}`; const T = `1ZE2EMR${stamp}0009`;
  const T2 = `1ZE2EMR${stamp}0012`; const T3 = `1ZE2EMR${stamp}0013`;
  const [oo] = await q(`INSERT INTO online_orders (store, order_number, tracking_number) VALUES ($1, $2, $3) RETURNING id`, [NIKE, ORDER, `${T}, ${T2}, ${T3}`]);
  try {
    const photos = { labelPhotos: [LABEL], boxPhotos: [BOX], manifestPhotos: [SLIP] };
    let r = await report(request, { origin: 'online', tracking: T, store: STORE, listed: 2, got: 1, ...photos });           // no order # typed
    expect(r.ok(), await r.text()).toBeTruthy();
    const borrowed = (await r.json()).row;
    expect(borrowed.manifest).toMatchObject({ store: STORE, orderNumber: ORDER, orderStore: NIKE });
    r = await report(request, { origin: 'online', tracking: `1ZE2EMR${stamp}0010`, store: STORE, orderNumber: ORDER, listed: 2, got: 1, ...photos });
    const real = (await r.json()).row;
    expect(real.manifest.orderStore).toBeUndefined();
    expect(real.manifest.orderTyped).toBe(true);
    r = await report(request, { origin: 'online', tracking: `1ZE2EMR${stamp}0011`, store: STORE, orderNumber: ORDER.toLowerCase(), listed: 3, got: 1, ...photos });
    const real2 = (await r.json()).row;
    // The same Nike-linked parcel situation, but the reporter READ the number off the Kohls slip and typed it.
    r = await report(request, { origin: 'online', tracking: T2, store: STORE, orderNumber: ORDER, listed: 2, got: 1, ...photos });
    expect(r.ok(), await r.text()).toBeTruthy();
    const typed = (await r.json()).row;
    expect(typed.manifest).toMatchObject({ store: STORE, orderNumber: ORDER, orderTyped: true });
    expect(typed.manifest.orderStore).toBeUndefined();
    // The form filled the on-file number in by itself and the reporter never touched it: not typed.
    // Whatever number the form still held (here: one left over from another parcel), the saved one is THIS
    // parcel's on-file number, with that order's store.
    r = await report(request, { origin: 'online', tracking: T3, store: STORE, orderNumber: 'LEFTOVER-77', orderNumberFilled: true, listed: 2, got: 1, ...photos });
    expect(r.ok(), await r.text()).toBeTruthy();
    const filled = (await r.json()).row;
    expect(filled.manifest).toMatchObject({ store: STORE, orderNumber: ORDER, orderStore: NIKE });
    expect(filled.manifest.orderTyped).toBeUndefined();
    // A filled number on a parcel with NO order on file is nobody's: nothing is saved, it stands alone.
    r = await report(request, { origin: 'online', tracking: `1ZE2EMR${stamp}0014`, store: STORE, orderNumber: ORDER, orderNumberFilled: true, listed: 2, got: 1, ...photos });
    expect(r.ok(), await r.text()).toBeTruthy();
    const nobody = (await r.json()).row;
    expect(nobody.manifest.orderNumber).toBeNull();
    expect(groupManifestReports([nobody, real, real2]).map((g) => g.rows.map((x) => x.id))).toEqual([[nobody.id], [real.id, real2.id]]);
    // A store the form filled in and nobody edited is not trusted either: whatever it held, the saved store is
    // the one of THIS parcel's order on file — so a typed number is paired with the right store.
    await q(`UPDATE online_orders SET tracking_number = tracking_number || $2 WHERE id = $1`, [oo.id, `, 1ZE2EMR${stamp}0015`]);
    r = await report(request, { origin: 'online', tracking: `1ZE2EMR${stamp}0015`, store: STORE, storeFilled: true, orderNumber: 'B2', listed: 2, got: 1, ...photos });
    expect(r.ok(), await r.text()).toBeTruthy();
    const restored = (await r.json()).row;
    expect(restored).toMatchObject({ supplier: NIKE });
    expect(restored.manifest).toMatchObject({ store: NIKE, orderNumber: 'B2', orderTyped: true });
    const twin = (store, id) => ({ id, type: 'manifest', status: 'open', expected_count: 2, received_count: 1, manifest: { store, orderNumber: 'B2', orderTyped: true } });
    expect(groupManifestReports([restored, twin(NIKE, 900001), twin(STORE, 900002)]).map((g) => g.rows.map((x) => x.id))).toEqual([[restored.id, 900001], [900002]]);
    // As the page receives them: the two real reports are one card, the borrowed one stands alone.
    const list = await (await request.get('/api/inbound-issues/list?view=open', { headers: PH })).json();
    const mine = list.rows.filter((x) => [borrowed.id, real.id, real2.id, typed.id, filled.id].includes(x.id));
    expect(mine).toHaveLength(5);
    expect(groupManifestReports(mine).map((g) => g.rows.map((x) => x.id)).sort((a, b) => a[0] - b[0])).toEqual([[borrowed.id], [real.id, real2.id, typed.id], [filled.id]]);
  } finally {
    await q(`DELETE FROM online_orders WHERE id = $1`, [oo.id]);
    await q(`DELETE FROM inbound_issue_events WHERE issue_id IN (SELECT id FROM inbound_issues WHERE supplier = $1)`, [NIKE]);
    await q(`DELETE FROM inbound_issues WHERE supplier = $1`, [NIKE]);
  }
});

test('a link to one report shows nothing else while it is being read: no other card, no Take button', async ({ page }) => {
  const row = (id) => ({ id, type: 'manifest', scope: 'shipment', status: 'open', expected_count: 2, received_count: 1, supplier: 'Kohls', tracking_number: `1ZMOCK${id}`,
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [], manifest: { origin: 'online', store: 'Kohls', orderNumber: 'D-4', lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } });
  let answer;                                                                  // the detail read is held until the test lets it go
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows: [row(9300), row(9301)], counts: { open: 2, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/inbound-issues/get?*', (route) => new Promise((done) => { answer = () => done(route.fulfill({ json: { ok: true, row: { ...row(4242), manifest: { ...row(4242).manifest, orderNumber: 'Z-9' }, events: [] } } })); }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?view=open&id=004242');                 // a zero-padded link is still #4242
  // The list is in (its counts are on the tabs) and the one report is not yet.
  await expect(page.getByRole('tab', { name: 'New (2)' })).toBeVisible();
  await expect(page.getByText('Opening case #004242…')).toBeVisible();
  await expect(page.locator('.mr-group, .ii-case')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Take/ })).toHaveCount(0);
  await expect.poll(() => typeof answer).toBe('function');
  answer();
  await expect(page.locator('#case-4242')).toBeVisible();
  await expect(page.locator('.mr-group')).toHaveCount(0);
  await expect(page.locator('#case-9300, #case-9301')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('.mr-group').filter({ has: page.locator('#case-9300') }).locator('#case-9301')).toHaveCount(1);
});

// The form looks the tracking number up and can fill the order # by itself. What it SENDS must
// say whether the reporter read that number off the slip or the form put it there.
test('the form: an order # it filled in by itself is sent as filled, and is not offered at all to a slip from another store', async ({ page }) => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const sent = []; let release; let n = 0;
  await page.route('**/api/inbound-issues/list?*', (route) => route.fulfill({ json: { ok: true, rows: [], counts: { open: 0, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/online-orders/by-tracking?*', (route) => new Promise((done) => { release = (order = { id: 1, store: 'Nike', order_number: 'A1', lines: [] }) => done(route.fulfill({ json: { ok: true, order } })); }));
  await page.route('**/api/inbound-issues/photo-sign', (route) => { n += 1; return route.fulfill({ json: { ok: true, uploadUrl: `https://uploads.e2e.test/put-${n}`, publicUrl: `https://example.com/e2e-mr-form-${n}.jpg` } }); });
  await page.route('https://uploads.e2e.test/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route('**/api/inbound-issues/manifest-report', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 400, json: { ok: false, error: 'Held by the test.' } }); });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/inbound-issues?new=1');
  const form = page.getByRole('dialog', { name: 'Report a manifest discrepancy' });
  const orderNo = form.getByLabel(/Order #/);
  const store = form.getByPlaceholder(/Foot Locker/);

  // The lookup is still out when the reporter types the store off the slip: Kohls.
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0001');
  await store.click();                                                         // leaves the tracking field: the lookup starts
  await expect.poll(() => typeof release).toBe('function');
  await store.fill('Kohls');
  release();
  await expect(form.locator('.mr-order')).toContainText('On file: Nike');
  await expect(store).toHaveValue('Kohls');
  await expect(orderNo).toHaveValue('');                                       // Nike's number is not offered to a Kohls slip

  await form.getByLabel('Pairs the manifest lists').fill('2');
  await form.getByLabel('Pairs in the box').fill('1');
  await form.getByLabel(/carton is already thrown away/).check();
  const files = form.locator('input[type=file]:not([capture])');
  await expect(files).toHaveCount(2);
  await files.nth(0).setInputFiles({ name: 'boxes.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.locator('img')).toHaveCount(1);
  await files.nth(1).setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.locator('img')).toHaveCount(2);
  const send = async () => { const before = sent.length; await form.getByRole('button', { name: 'Send to the PH team' }).click(); await expect.poll(() => sent.length).toBe(before + 1); return sent.at(-1); };

  expect(await send()).toMatchObject({ store: 'Kohls', orderNumber: '', orderNumberFilled: false });
  // The reporter reads A1 off the Kohls slip and types it: typed.
  await orderNo.fill('A1');
  expect(await send()).toMatchObject({ store: 'Kohls', orderNumber: 'A1', orderNumberFilled: false });

  // The reporter says it is a SUPPLIER's parcel while a lookup is still out; the lookup then finds an
  // online order for that tracking number. Their choice stands (it decides the pile the case goes on).
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0077');
  release = null;
  await form.getByLabel('Pairs in the box').click();                           // leaves the tracking field: the lookup starts
  await expect.poll(() => typeof release).toBe('function');
  await form.getByRole('tab', { name: 'Supplier' }).click();
  release();
  await expect(form.locator('.mr-order')).toContainText('On file: Nike');
  await expect(form.getByRole('tab', { name: 'Supplier' })).toHaveAttribute('aria-selected', 'true');
  expect(await send()).toMatchObject({ origin: 'supplier' });
  await form.getByRole('tab', { name: 'Online order' }).click();

  // Another parcel, nothing typed yet when the lookup answers: the form fills the store AND the number…
  await store.fill(''); await orderNo.fill(''); release = null;
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0002');
  await form.getByLabel('Note').click();
  await expect.poll(() => typeof release).toBe('function');
  release();
  await expect(store).toHaveValue('Nike');
  await expect(orderNo).toHaveValue('A1');
  expect(await send()).toMatchObject({ store: 'Nike', orderNumber: 'A1', orderNumberFilled: true });
  // …the slip turns out to be Kohls: the store is corrected, the number left alone. Still "filled", so the
  // server files it under the on-file order's store and it will not join a Kohls card.
  await store.fill('Kohls');
  expect(await send()).toMatchObject({ store: 'Kohls', orderNumber: 'A1', orderNumberFilled: true });
  // The tracking number itself was wrong and is corrected: the parcel is on Kohls order B2. The A1 the form
  // had filled for the first number does not stay behind — it is replaced by this parcel's own.
  release = null;
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0003');
  await form.getByLabel('Note').click();
  await expect(orderNo).toHaveValue('');                                       // gone before the new lookup answers
  await expect.poll(() => typeof release).toBe('function');
  release({ id: 2, store: 'Kohls', order_number: 'B2', lines: [] });
  await expect(orderNo).toHaveValue('B2');
  expect(await send()).toMatchObject({ tracking: '1ZMOCKTRACK0003', store: 'Kohls', orderNumber: 'B2', orderNumberFilled: true });
  // The reporter checks the slip and types the number: now it is the slip's, and a later tracking fix leaves it.
  await orderNo.fill(''); await orderNo.pressSequentially('A1');
  expect(await send()).toMatchObject({ store: 'Kohls', orderNumber: 'A1', orderNumberFilled: false });
  release = null;
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0004');
  await form.getByLabel('Note').click();
  await expect.poll(() => typeof release).toBe('function');
  release({ id: 2, store: 'Kohls', order_number: 'B2', lines: [] });
  await expect(form.locator('.mr-order')).toContainText('order #B2');
  await expect(orderNo).toHaveValue('A1');
  expect(await send()).toMatchObject({ tracking: '1ZMOCKTRACK0004', store: 'Kohls', orderNumber: 'A1', orderNumberFilled: false, storeFilled: false });

  // Nothing typed at all: the first tracking number fills Nike / A1, and it was the wrong number. Corrected,
  // the parcel is on Kohls / B2. NEITHER leftover stays: not the number, not the store.
  await store.fill(''); await orderNo.fill(''); release = null;
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0005');
  await form.getByLabel('Note').click();
  await expect.poll(() => typeof release).toBe('function');
  release();
  await expect(store).toHaveValue('Nike');
  await expect(orderNo).toHaveValue('A1');
  release = null;
  await form.getByPlaceholder(/Scan or type it/).fill('1ZMOCKTRACK0006');
  await form.getByLabel('Note').click();
  await expect(store).toHaveValue('');
  await expect(orderNo).toHaveValue('');
  await expect.poll(() => typeof release).toBe('function');
  release({ id: 2, store: 'Kohls', order_number: 'B2', lines: [] });
  await expect(store).toHaveValue('Kohls');
  await expect(orderNo).toHaveValue('B2');
  expect(await send()).toMatchObject({ tracking: '1ZMOCKTRACK0006', store: 'Kohls', orderNumber: 'B2', storeFilled: true, orderNumberFilled: true });
  // The reporter types B2 off the slip, the store still as the form filled it: Kohls / B2, the number typed.
  await orderNo.fill(''); await orderNo.pressSequentially('B2');
  expect(await send()).toMatchObject({ store: 'Kohls', orderNumber: 'B2', storeFilled: true, orderNumberFilled: false });
});
