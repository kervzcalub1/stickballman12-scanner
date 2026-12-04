// Manifest discrepancy reports (docs/context/manifest-reports.md).
//
// The owner's ask: the paper in a parcel says 4 pairs, the box holds 2. The warehouse
// reports it with a photo of the boxes and a photo of the manifest, the PH team is told,
// and it has its own page. What has to hold:
//   · no photos, no report (both kinds are required);
//   · it needs no batch, no order on file: a parcel can be reported before it is received;
//   · it is an inbound-issues case, so PH takes it the usual way, and one parcel is one case;
//   · the page shows the counts, the rows that differ and the two sets of photos.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { groupManifestReports, groupSummary, groupGapWords, reportIdentity } from '../src/lib/manifestReports.js';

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
let caseId;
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
  expect((await r.json()).row).toMatchObject({ expected_count: 6, received_count: 5, tracking_number: null });
});

test('it is on the page list, and PH takes it like any case', async ({ request }) => {
  let list = await (await request.get('/api/inbound-issues/manifests?view=open', { headers: PH })).json();
  expect(list.canWork).toBe(true);
  expect(list.rows.some((x) => x.id === caseId)).toBe(true);
  expect(list.counts.open).toBeGreaterThanOrEqual(2);
  // The warehouse reads the list but cannot take a case.
  const wh = await (await request.get('/api/inbound-issues/manifests?view=open', { headers: WH })).json();
  expect(wh.canWork).toBe(false);
  expect((await request.post('/api/inbound-issues/action', { headers: WH, data: { id: caseId, action: 'claim' } })).status()).toBe(403);

  const take = await request.post('/api/inbound-issues/action', { headers: PH, data: { id: caseId, action: 'claim' } });
  expect(take.ok(), await take.text()).toBeTruthy();
  list = await (await request.get('/api/inbound-issues/manifests?view=working', { headers: PH })).json();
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
  await page.goto(`/manifest-reports?id=${caseId}`);
  const card = page.locator(`#report-${caseId}`);
  await expect(card).toContainText('SHORT by 2');
  await expect(card).toContainText(STORE);
  await expect(card).toContainText('W123456');
  await expect(card.locator('.mr-lines tbody tr')).toHaveCount(2);
  await expect(card.getByRole('button', { name: 'Open the photo: The boxes' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Open the photo: The manifest' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: /Take it/ })).toHaveCount(0);   // the warehouse reports, PH takes

  await page.getByRole('button', { name: '+ Report a discrepancy' }).click();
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

test('the PH team has its own copy of the page', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto('/ph/manifest-reports?view=working');
  await expect(page.locator(`#report-${caseId}`)).toContainText('SHORT by 2');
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
  await page.goto(`/ph/manifest-reports?view=open&q=${encodeURIComponent(STORE)}`);
  const group = page.locator('.mr-group').filter({ has: page.locator(`#report-${a}`) });
  await expect(group).toHaveCount(1);
  await expect(group.locator(`#report-${b}`)).toHaveCount(1);
  await expect(group.locator('.mr-parcel')).toHaveCount(2);
  await expect(group).toContainText('2 reports on this order');
  await expect(group.locator('.ii-head b').first()).toHaveText('Order #W-777 001');     // as the first report typed it
  await expect(group).toContainText('2 not taken');
  await expect(group.locator('.ii-title').first()).toContainText('manifests list 7 · in the boxes 4');
  await expect(group.locator('.ii-title').first()).toContainText('SHORT by 3 in total');
  // Each parcel keeps its own tracking number and its own way into its case.
  await expect(group.locator(`#report-${a}`)).toContainText(`1ZE2EMR${stamp}0002`);
  await expect(group.locator(`#report-${b}`)).toContainText(`1ZE2EMR${stamp}0003`);
  // Another order of the same store is its own card.
  await expect(page.locator(`#report-${c}`)).toHaveClass(/ii-case/);
  await expect(page.locator('.mr-group').filter({ has: page.locator(`#report-${c}`) })).toHaveCount(0);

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
  // They moved to Being worked, still as one card.
  await page.goto(`/ph/manifest-reports?view=working&q=${encodeURIComponent(STORE)}`);
  const worked = page.locator('.mr-group').filter({ has: page.locator(`#report-${a}`) });
  await expect(worked.locator(`#report-${b}`)).toHaveCount(1);
  await expect(worked).toContainText('2 being worked');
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
  await page.route('**/api/inbound-issues/manifests?*', (route) => { lists += 1; return route.fulfill({ json: { ok: true, rows, counts: { open: 4, working: 0 }, canWork: true, me: PH_USER.uid } }); });
  await page.route('**/api/inbound-issues/action', async (route) => {
    const { id } = route.request().postDataJSON(); claims.push(id);
    await new Promise((done) => setTimeout(done, 600));
    if (id !== 9002) return route.fulfill({ status: 409, json: { ok: false, error: `E2E Ruby already took #${id}.` } });
    return route.fulfill({ json: { ok: true, row: { id } } });
  });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ph/manifest-reports?view=open');
  const A = page.locator('.mr-group').filter({ has: page.locator('#report-9001') });
  const B = page.locator('.mr-group').filter({ has: page.locator('#report-9003') });
  await expect(A.locator('#report-9002')).toHaveCount(1);                     // Macy’s = Macys, A-1 = a1
  await expect(B.locator('.ii-head b').first()).toHaveText(`Order #${LONG}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  // One parcel short, the other over, the same shoe: equal in total, and NOT "different pairs".
  await expect(A.locator('.ii-title').first()).toContainText('manifests list 4 · in the boxes 4');
  await expect(A.locator('.ii-title').first()).toContainText('same total — see each parcel');
  await expect(A.locator('.ii-title').first()).not.toContainText('different pairs');
  await expect(A.locator('#report-9001')).toContainText('SHORT by 1');
  await expect(A.locator('#report-9002')).toContainText('1 EXTRA');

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
  const LISTS = { open: [row(9003, 'open', LONG), row(9004, 'open', LONG)], working: [row(9100, 'in_progress', 'B-2')] };
  const asked = []; const claims = [];
  await page.route('**/api/inbound-issues/manifests?*', (route) => {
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
  await page.goto('/ph/manifest-reports?view=open');

  await page.getByRole('button', { name: '✋ Take all 2' }).click();
  // Mid-run (the first claim has not answered yet) the reader moves to Being worked.
  const mark = asked.length;
  await page.getByRole('tab', { name: /Being worked/ }).click();
  await expect(page.locator('#report-9100')).toBeVisible();
  // The run finishes and reads the list again: the tab ON SCREEN, not the one it started on.
  await expect(page.getByRole('status')).toContainText(`#9003, #9004 are yours (order #${LONG})`);
  expect(claims).toEqual([9003, 9004]);
  await expect.poll(() => asked.at(-1)).toBe('working');
  expect(asked.slice(mark)).not.toContain('open');                            // never the tab it started on
  await expect(page.getByRole('tab', { name: /Being worked/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#report-9100')).toBeVisible();
  await expect(page.locator('#report-9003, #report-9004')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Take/ })).toHaveCount(0);
  // The 80-character order # is in the result line, and the page still does not scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('a report link that cannot be read: the page settles, says so, and the list and counts stay usable', async ({ page }) => {
  const one = { id: 9200, type: 'manifest', scope: 'shipment', status: 'open', expected_count: 2, received_count: 1, supplier: 'Kohls', tracking_number: '1ZMOCK9200',
    created_at: new Date().toISOString(), reported_by: 'E2E MR Brent', photos: [], manifest: { origin: 'online', store: 'Kohls', orderNumber: 'C-3', lines: [], boxPhotos: [], manifestPhotos: [], labelPhotos: [] } };
  await page.route('**/api/inbound-issues/manifests?*', (route) => route.fulfill({ json: { ok: true, rows: [one], counts: { open: 1, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/inbound-issues/get?*', (route) => route.fulfill({ status: 404, json: { ok: false, error: 'No such case.' } }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/manifest-reports?view=open&id=4242');
  await expect(page.locator('.error')).toContainText('Report #4242 could not be opened: No such case.');
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Not taken (1)' })).toBeVisible();          // the counts came with the list
  await expect(page.locator('#report-9200')).toHaveCount(0);                             // another case is not shown as #4242
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('#report-9200')).toBeVisible();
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
    const list = await (await request.get('/api/inbound-issues/manifests?view=open', { headers: PH })).json();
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
  await page.route('**/api/inbound-issues/manifests?*', (route) => route.fulfill({ json: { ok: true, rows: [row(9300), row(9301)], counts: { open: 2, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/inbound-issues/get?*', (route) => new Promise((done) => { answer = () => done(route.fulfill({ json: { ok: true, row: { ...row(4242), manifest: { ...row(4242).manifest, orderNumber: 'Z-9' }, events: [] } } })); }));
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/manifest-reports?view=open&id=004242');                 // a zero-padded link is still #4242
  // The list is in (its counts are on the tabs) and the one report is not yet.
  await expect(page.getByRole('tab', { name: 'Not taken (2)' })).toBeVisible();
  await expect(page.getByText('Opening report #004242…')).toBeVisible();
  await expect(page.locator('.mr-group, .ii-case')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Take/ })).toHaveCount(0);
  await expect.poll(() => typeof answer).toBe('function');
  answer();
  await expect(page.locator('#report-4242')).toBeVisible();
  await expect(page.locator('.mr-group')).toHaveCount(0);
  await expect(page.locator('#report-9300, #report-9301')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('.mr-group').filter({ has: page.locator('#report-9300') }).locator('#report-9301')).toHaveCount(1);
});

// The form looks the tracking number up and can fill the order # by itself. What it SENDS must
// say whether the reporter read that number off the slip or the form put it there.
test('the form: an order # it filled in by itself is sent as filled, and is not offered at all to a slip from another store', async ({ page }) => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const sent = []; let release; let n = 0;
  await page.route('**/api/inbound-issues/manifests?*', (route) => route.fulfill({ json: { ok: true, rows: [], counts: { open: 0, working: 0 }, canWork: true, me: PH_USER.uid } }));
  await page.route('**/api/online-orders/by-tracking?*', (route) => new Promise((done) => { release = (order = { id: 1, store: 'Nike', order_number: 'A1', lines: [] }) => done(route.fulfill({ json: { ok: true, order } })); }));
  await page.route('**/api/inbound-issues/photo-sign', (route) => { n += 1; return route.fulfill({ json: { ok: true, uploadUrl: `https://uploads.e2e.test/put-${n}`, publicUrl: `https://example.com/e2e-mr-form-${n}.jpg` } }); });
  await page.route('https://uploads.e2e.test/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route('**/api/inbound-issues/manifest-report', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 400, json: { ok: false, error: 'Held by the test.' } }); });
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(PH_USER), JSON.stringify({ username: PH_USER.username, name: PH_USER.name, role: PH_USER.role })]);
  await page.goto('/ph/manifest-reports?new=1');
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
