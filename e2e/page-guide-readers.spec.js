// ONE HELP OBJECT PER READER (docs/context/page-guide.md). The guide's "Every situation" list
// shows every key of the help object it is given, so a page with several kinds of reader gives
// it that reader's keys only. For each retrofitted page and each of its readers, the pure tests
// check that:
//   1. every key the page's key function can return for that reader is in that reader's object,
//      and so is the mount's fallback;
//   2. the reader's texts and tours quote none of the buttons only ANOTHER reader has (the word
//      lists are the screen's own labels: each one must still be in the screen's source);
//   3. the texts come from the one master object (a reader's entry is the master's, or one of
//      the few that are worded for that reader), and every line is still a complete sentence.
// Then one browser test per page opens "Every situation" as the restricted reader and checks
// that only that reader's titles are listed. The list calls are answered here, not by the data.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { loginAs } from './helpers/auth.js';
import { PH_PATHS } from '../src/lib/ph.js';
import { INBOUND_ISSUES_HELP, inboundIssuesHelpFor, inboundIssuesFallback, inboundIssuesHelpKey, inboundIssuesTourFor } from '../src/lib/help/inboundIssues.js';
import { RESCALE_REQ_HELP, rescaleReqHelpFor, rescaleReqHelpKey, rescaleReqTourFor } from '../src/lib/help/rescaleRequests.js';
import { BATCHES_HELP, batchesHelpFor, batchesFallback, batchesHelpKey, batchesTourFor } from '../src/lib/help/batches.js';
import { INVENTORY_HELP, inventoryHelpFor, inventoryFallback, inventoryHelpKey, inventoryTourFor } from '../src/lib/help/inventory.js';
import { MY_SCANS_HELP, myScansHelpFor, myScansHelpKey, myScansTour } from '../src/lib/help/myScans.js';
import { NO_BOX_HELP, noBoxHelpFor, noBoxFallback, noBoxHelpKey, noBoxTourFor } from '../src/lib/help/noBox.js';
import { SCAN_OUT_HELP, scanOutHelpFor, scanOutHelpKey, scanOutTourFor } from '../src/lib/help/scanOut.js';
import { MOVE_SHOE_HELP, moveShoeHelpFor, moveShoeHelpKey, moveShoeTourFor } from '../src/lib/help/moveShoe.js';
import { RECEIVING_HELP, receivingHelpFor, receivingFallback, receivingHelpKey, receivingTourFor } from '../src/lib/help/receiving.js';
import { RECOUNT_HELP, recountHelpFor, recountHelpKey, recountTour } from '../src/lib/recountHelp.js';

const src = (...files) => files.map((f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8')).join('\n');
const sentence = (t) => /[.?!”]$/.test(t);
const q = (label) => `“${label}”`;

// Every combination of the listed values: { a: [0, 1], b: ['x', 'y'] } -> 4 states.
function* grid(spec) {
  const names = Object.keys(spec);
  const total = names.reduce((n, k) => n * spec[k].length, 1);
  for (let i = 0; i < total; i++) {
    let r = i; const s = {};
    for (const k of names) { s[k] = spec[k][r % spec[k].length]; r = Math.floor(r / spec[k].length); }
    yield s;
  }
}
const B = [false, true];

/**
 * One reader of one page.
 *   help / tour   what the mount passes for this reader     master   the page's one source
 *   fallback      the mount's fallback key                  states   every state the screen can be in FOR THIS READER
 *   keyOf         the page's key function                   labels   buttons only another reader has, as the screen writes them
 *   phrases       the same, where the guide names a control in plain words     screen   the source the labels come from
 *   own           keys whose text is worded for this reader (all others must BE the master's entry)
 */
function checkReader(name, { help, tour, master, fallback, states, keyOf, labels = [], phrases = [], screen = '', own = [] }) {
  expect(help[fallback], `${name}: the fallback "${fallback}" is one of the reader's texts`).toBeTruthy();
  // 1. Every key the screen can ask for is there.
  const seen = new Set();
  for (const s of states) seen.add(keyOf(s));
  for (const k of seen) expect(help[k], `${name}: the key "${k}" can be returned, so it has a text`).toBeTruthy();
  // 3. One source of the texts.
  for (const [k, h] of Object.entries(help)) {
    expect(master[k], `${name}: "${k}" is a key of the master`).toBeTruthy();
    if (!own.includes(k)) expect(h === master[k], `${name}: "${k}" is the master's own entry`).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${name} ${k}: ${t}`).toBeTruthy();
    expect(h.steps.length, `${name} ${k}`).toBeGreaterThan(0);
  }
  // 2. None of the other readers' buttons, in the texts or in the tours.
  const parts = Object.keys(help).flatMap((k) => tour(k) || []);
  for (const p of parts) for (const t of [p.title, ...p.points]) expect(sentence(t), `${name} tour: ${t}`).toBeTruthy();
  const all = JSON.stringify(help) + JSON.stringify(parts);
  for (const label of labels) {
    expect(screen.includes(label), `${name}: “${label}” is still a label of the screen`).toBeTruthy();
    expect(all.includes(q(label)), `${name}: the guide must not name ${q(label)}`).toBeFalsy();
  }
  for (const words of phrases) expect(all.includes(words), `${name}: the guide must not say "${words}"`).toBeFalsy();
  return seen;
}

// ---------------------------------------------------------------------------------------------
test('Inbound Issues: the warehouse and the PH team each get their own texts', () => {
  const screen = src('src/screens/InboundIssues.jsx');
  const views = ['open', 'in_progress', 'waiting', 'mine', 'warehouse', 'resolved', 'all'];
  const states = (canWork) => [...grid({ loaded: B, error: B, claimErr: B, focus: B, focusMissing: B, rows: [0, 2], q: B, sup: B, view: views, urgent: B, late: B, capped: B })].map((s) => ({ ...s, canWork }));
  // Buttons the screen renders only when `canWork`.
  const work = ['✋ Take it', 'Waiting on supplier…', 'Back in progress', '✓ Resolve…', 'Ask the warehouse…', 'Sellable after all', '🚫 Not sellable…', 'Hand to…', 'Put back', 'Reopen…', '📧 Find order email…'];
  const wh = checkReader('Inbound Issues / warehouse', { help: inboundIssuesHelpFor(false), tour: inboundIssuesTourFor(false), master: INBOUND_ISSUES_HELP,
    fallback: inboundIssuesFallback(false), states: states(false), keyOf: inboundIssuesHelpKey, labels: work, phrases: ['Take all'], screen, own: ['not_done', 'resolved'] });
  expect(screen).toContain('Take all');
  const ph = checkReader('Inbound Issues / PH', { help: inboundIssuesHelpFor(true), tour: inboundIssuesTourFor(true), master: INBOUND_ISSUES_HELP,
    fallback: inboundIssuesFallback(true), states: states(true), keyOf: inboundIssuesHelpKey });
  // Each reader's list is exactly what that reader can be shown.
  expect(Object.keys(inboundIssuesHelpFor(false)).sort()).toEqual([...wh].sort());
  expect(Object.keys(inboundIssuesHelpFor(true)).sort()).toEqual([...ph].sort());
  for (const k of ['urgent', 'take', 'late', 'working', 'waiting', 'jobs_ph', 'all']) expect(inboundIssuesHelpFor(false)[k], k).toBeUndefined();
  for (const k of ['wh', 'wh_jobs']) expect(inboundIssuesHelpFor(true)[k], k).toBeUndefined();
  // Before the list answered, the flag is false: the reader gets the smaller set, never the larger.
  expect(inboundIssuesHelpFor(undefined)).toBe(inboundIssuesHelpFor(false));
  // A list cut at N rows says "shows up to N", never that more exist.
  expect(INBOUND_ISSUES_HELP.capped.title).toBe('This list shows up to 1,500 cases.');
  expect(JSON.stringify(INBOUND_ISSUES_HELP.capped)).not.toMatch(/more cases than|Only the first/);
  expect(screen).not.toMatch(/the first 1,500|message="The warehouse is told on Telegram|get a Telegram message\.|the warehouse is told on Telegram to pull/);
});

test('Rescale Requests: the counter and the PH team each get their own texts', () => {
  const screen = src('src/screens/RescaleRequests.jsx', 'src/components/NudgeButton.jsx');
  const list = { loaded: B, error: B, rows: [0, 3], capped: B, open: B, audited: B, counted: B };
  // The warehouse / an admin at /rescalereq: a count can be open; PH's form, edit, cancel and plan cannot.
  const audit = [...grid({ ...list, auditing: B, auditMode: ['scan', 'type'], auditCam: B, refused: B })].map((s) => ({ ...s, canAudit: true }));
  // The PH team: the form (its own mount), an edit, a cancel, a plan with unsaved changes; never a count.
  const ph = [...[...grid({ ...list, editing: B, cancelling: B, dirty: B })].map((s) => ({ ...s, canCreate: true })),
    { form: 'new' }, { form: 'new', formError: true }, { form: 'done' }];
  const phOnly = ['+ New request', 'Edit request…', 'Cancel request…', 'Nudge…', 'Save plan', '✓ Rescale done', 'Save changes', 'Discard', 'Yes, cancel it', 'Keep request', 'Submit request', 'Closed', 'Cancelled'];
  const countOnly = ['🔍 Audit shelf', 'Submit audit', '↶ Undo last scan', 'Scanning', 'Typing'];
  const a = checkReader('Rescale Requests / counter', { help: rescaleReqHelpFor({ canAudit: true }), tour: rescaleReqTourFor({ canAudit: true }), master: RESCALE_REQ_HELP,
    fallback: 'ready', states: audit, keyOf: rescaleReqHelpKey, labels: phOnly, phrases: ['“↻”', 'Global indicator'], screen, own: ['error'] });
  const p = checkReader('Rescale Requests / PH', { help: rescaleReqHelpFor({ canCreate: true }), tour: rescaleReqTourFor({ canCreate: true }), master: RESCALE_REQ_HELP,
    fallback: 'ready', states: ph, keyOf: rescaleReqHelpKey, labels: countOnly, screen });
  expect(rescaleReqHelpFor({ canCreate: true }).form, 'the form mount’s fallback').toBeTruthy();
  expect(Object.keys(rescaleReqHelpFor({ canAudit: true })).sort()).toEqual([...a].sort());
  expect(Object.keys(rescaleReqHelpFor({ canCreate: true })).sort()).toEqual([...p].sort());
  // Neither flag (never mounted): the list's own texts only. Both: every text applies.
  const look = checkReader('Rescale Requests / neither', { help: rescaleReqHelpFor({}), tour: rescaleReqTourFor({}), master: RESCALE_REQ_HELP,
    fallback: 'ready', states: [...grid(list)], keyOf: rescaleReqHelpKey, labels: [...phOnly, ...countOnly], screen, own: ['error'] });
  expect([...look].every((k) => rescaleReqHelpFor({})[k])).toBeTruthy();
  expect(rescaleReqHelpFor({ canAudit: true, canCreate: true })).toBe(RESCALE_REQ_HELP);
  // WHY each grid leaves the other reader's states off: the screen draws them behind that reader's flag.
  for (const line of ["{canAudit && r.status === 'open' && (auditId === r.id ? (", "{canCreate && r.status === 'open' && editId === r.id && (", "{canCreate && r.status === 'open' && (cancelId === r.id ? (",
    "const editable = canCreate && r.status === 'audited';", "{canCreate && <button className=\"btn sm primary\" onClick={() => { if (leavePlansOk()) setMode('new'); }}>+ New request</button>}"]) expect(screen.includes(line), line).toBeTruthy();
  // "Shows up to N", and no Telegram message stated as sent.
  expect(RESCALE_REQ_HELP.capped.title).toBe('This list shows up to 500 requests.');
  expect(JSON.stringify(RESCALE_REQ_HELP.capped) + JSON.stringify(rescaleReqTourFor({ canAudit: true })('capped'))).not.toMatch(/more requests than|Only the newest|is cut at|the others/);
  expect(screen).not.toContain('Only the newest 500');
  expect(JSON.stringify(RESCALE_REQ_HELP) + JSON.stringify(rescaleReqTourFor({ canCreate: true })('ph_open'))).not.toMatch(/send(s)? the warehouse a Telegram message/);
});

test('Batches: a reader who only reads, and one who cannot audit, get no text about buttons they lack', () => {
  const screen = src('src/screens/BatchPage.jsx', 'src/components/AuditTake.jsx');
  const listStates = { view: ['list'], error: B, listError: B, loaded: B, searching: B, searchBusy: B, searchError: B, hits: [0, 2], filtering: B, datesBackwards: B, auditPending: B };
  const batchStates = { view: ['batch'], error: B, isOpen: B, merged: B, auditPending: B, auditHeldByOther: B, unlinked: B, trackingMatch: B, pendingBoxes: [0, 1] };
  const editOnly = ['+ Add box', 'Finish batch', 'Reopen', 'Edit box', 'Add items', 'Delete batch…'];
  const auditOnly = ['Take it', 'Mark audited', 'Sign off the audit'];
  for (const readOnly of B) for (const canAudit of B) {
    const r = { readOnly, canAudit };
    const states = [...grid(listStates), ...grid(batchStates)].map((s) => ({ ...s, ...r }));
    const seen = checkReader(`Batches / ${readOnly ? 'read' : 'edit'}${canAudit ? '' : ', no audit'}`, { help: batchesHelpFor(r), tour: batchesTourFor(r), master: BATCHES_HELP,
      fallback: batchesFallback(r), states, keyOf: batchesHelpKey, screen,
      labels: [...(readOnly ? editOnly : []), ...(canAudit ? [] : auditOnly)],
      phrases: readOnly ? ['pencil', 'Receive it on Receiving'] : [],
      own: [...(readOnly ? ['search_none'] : []), ...(readOnly && !canAudit ? ['list_view_only'] : [])] });
    expect(batchesHelpFor(r)[batchesFallback(r, 'batch')], 'the open batch’s fallback').toBeTruthy();
    expect(Object.keys(batchesHelpFor(r)).sort()).toEqual([...seen, 'batch_loading', 'batch_error'].sort());   // those two come from the loading mount
  }
  // The page's own defaults: `canAudit` follows `readOnly` when it is not given.
  expect(batchesHelpFor({})).toBe(batchesHelpFor({ readOnly: false, canAudit: true }));
  expect(batchesHelpFor({ readOnly: true })).toBe(batchesHelpFor({ readOnly: true, canAudit: false }));
  // The PH team (read + audit) keeps the audit and the link to an order.
  const ph = batchesHelpFor({ readOnly: true, canAudit: true });
  for (const k of ['audit_waiting', 'batch_audit', 'batch_audit_held', 'batch_link_hint', 'list_view_only', 'batch_view_only']) expect(ph[k], k).toBeTruthy();
  for (const k of ['list', 'batch_open', 'batch_open_pending', 'batch_done', 'batch_audit_view']) expect(ph[k], k).toBeUndefined();
});

test('Inventory: the PH team’s view gets no text about the status controls it lacks', () => {
  const screen = src('src/screens/Inventory.jsx');
  const sticker = [null, { loading: true }, { error: true }, { state: 'assigned', item: true }, { state: 'assigned' }, { state: 'available' }, { state: 'void' }, { state: 'unknown' }, { state: 'other' }];
  const base = { mode: ['list', 'detail'], error: B, hasData: B, count: [0, 5], capped: B, rapid: B, camera: B, ticked: [0, 2], openLines: [0, 1], sticker, hasDetail: B, status: ['in_stock', 'sold', 'shipped'] };
  // A status that is picked and not saved needs the status controls: only the reader who has them can be there.
  const edit = [...grid({ ...base, staged: B, stagedDetail: B })].map((s) => ({ ...s, canEdit: true }));
  const view = [...grid(base)].map((s) => ({ ...s, canEdit: false }));
  const e = checkReader('Inventory / edit', { help: inventoryHelpFor(true), tour: inventoryTourFor(true), master: INVENTORY_HELP, fallback: inventoryFallback(true), states: edit, keyOf: inventoryHelpKey });
  const v = checkReader('Inventory / view', { help: inventoryHelpFor(false), tour: inventoryTourFor(false), master: INVENTORY_HELP, fallback: inventoryFallback(false), states: view, keyOf: inventoryHelpKey,
    labels: ['Edit status', 'Use tag'], phrases: ['Save', 'Status box', 'status button', 'pencil next to SKU', 'Pending change', 'press Add'], screen, own: ['selection', 'detail_closed'] });
  expect(Object.keys(inventoryHelpFor(true)).sort()).toEqual([...e].sort());
  expect(Object.keys(inventoryHelpFor(false)).sort()).toEqual([...v].sort());
  // WHY the view's grid has no status that is picked and not saved: the status controls are behind the flag.
  expect((screen.match(/\{canEditStock && \(/g) || []).length).toBeGreaterThanOrEqual(4);
  expect(screen).toContain('{canEditStock && (<>\n              <h3 className="rows-title">Set status / tag</h3>');
  // The view CAN remove a pair and mark one not sellable (those buttons are not behind the flag,
  // and the server allows both), so its texts no longer say that it cannot.
  expect(JSON.stringify(inventoryHelpFor(false))).not.toMatch(/remove a pair|removes a pair|cannot change them/);
  expect(inventoryHelpFor(false).selection.steps.join(' ')).toContain('“Remove ticked…”');
});

test('My Scans, No Box, Scan Out, Move Shoe: the restricted reader gets no text about the other reader’s buttons', () => {
  // My Scans: the PH team's Scan History has no way to Stock Check.
  const scans = [...grid({ hasData: B, loadError: B, error: B, capped: B, tab: ['received', 'scans', 'counts'], rows: [0, 4] })];
  for (const canCount of B) {
    checkReader(`My Scans / ${canCount ? 'warehouse' : 'PH'}`, { help: myScansHelpFor(canCount), tour: myScansTour, master: MY_SCANS_HELP, fallback: 'received', states: scans, keyOf: myScansHelpKey,
      labels: canCount ? [] : ['Count this size'], phrases: canCount ? [] : ['open Stock Check'], screen: src('src/screens/StockCheck.jsx'), own: canCount ? [] : ['counts_empty'] });
  }
  expect(src('src/screens/MyScans.jsx')).toContain('myScansHelpFor(!!onStockCheck)');

  // No Box ("Print box labels"): the PH team only looks.
  const nobox = (canEdit) => [...grid({ error: B, hasRows: B, loadError: B, count: [0, 3], queueEmpty: B, hidden: [0, 2] })].map((s) => ({ ...s, canEdit }));
  const nbScreen = src('src/screens/NoBoxReport.jsx');
  const nv = checkReader('No Box / PH', { help: noBoxHelpFor(false), tour: noBoxTourFor(false), master: NO_BOX_HELP, fallback: noBoxFallback(false), states: nobox(false), keyOf: noBoxHelpKey,
    labels: ['Box found → With Box', 'Use a box from stock', 'Box label', 'Other status…'], phrases: ['Print box labels'], screen: nbScreen });
  const ne = checkReader('No Box / warehouse', { help: noBoxHelpFor(true), tour: noBoxTourFor(true), master: NO_BOX_HELP, fallback: noBoxFallback(true), states: nobox(true), keyOf: noBoxHelpKey });
  expect(Object.keys(noBoxHelpFor(false)).sort()).toEqual([...nv].sort());
  expect(Object.keys(noBoxHelpFor(true)).sort()).toEqual([...ne].sort());
  expect(nbScreen).toContain('Print box labels');

  // Scan Out and Move Shoe: only an admin has “Everyone” / “Only mine”.
  const so = (admin) => [...grid({ camera: B, error: B, hasToday: B, loadError: B, fails: [0, 2], rows: [0, 3], canUndoLast: B, everyone: admin ? B : [false] })];
  const mv = (admin) => [...grid({ camera: B, to: B, toGone: B, sites: ['loading', 'ok', 'failed'], hasSites: B, changing: B, last: [null, 'ok', 'err', 'undo'], hasToday: B, loadError: B, everyone: admin ? B : [false] })];
  for (const admin of B) {
    const adminOnly = admin ? [] : ['Everyone', 'Only mine'];
    const s = checkReader(`Scan Out / ${admin ? 'admin' : 'warehouse'}`, { help: scanOutHelpFor(admin), tour: scanOutTourFor(admin), master: SCAN_OUT_HELP, fallback: 'ready', states: so(admin), keyOf: scanOutHelpKey, labels: adminOnly, screen: src('src/screens/ScanOut.jsx') });
    const m = checkReader(`Move Shoe / ${admin ? 'admin' : 'warehouse'}`, { help: moveShoeHelpFor(admin), tour: moveShoeTourFor(admin), master: MOVE_SHOE_HELP, fallback: 'ready', states: mv(admin), keyOf: moveShoeHelpKey, labels: adminOnly, screen: src('src/screens/MoveShoe.jsx') });
    expect(Object.keys(scanOutHelpFor(admin)).sort()).toEqual([...s].sort());
    expect(Object.keys(moveShoeHelpFor(admin)).sort()).toEqual([...m].sort());
  }
  expect(scanOutHelpFor(false).everyone).toBeUndefined();
  expect(moveShoeHelpFor(false).everyone).toBeUndefined();
  // WHY the warehouse's grid has no "everyone": the button, and the flag the key reads, are the admin's.
  for (const f of ['src/screens/ScanOut.jsx', 'src/screens/MoveShoe.jsx']) {
    expect(src(f)).toContain("{admin && <button className=\"btn ghost sm\" onClick={() => setEveryone((v) => !v)}>{everyone ? 'Only mine' : 'Everyone'}</button>}");
    expect(src(f)).toContain('everyone: admin && everyone');
  }
});

test('Receiving, In-Store Buying, Rescale Stock: each job gets its own texts', () => {
  const screen = src('src/screens/Receiving.jsx');
  // What each job can put on the screen (Receiving.jsx): Rescale has two steps and no shipment;
  // In-Store has the four steps but no order, no boxes of a batch, no pre-sell, no claim photos
  // and no "which pair" on an issue; Receiving a shipment has everything else.
  const step1Shipment = { finished: B, numberTaken: B, dupWaiting: B, poSuggest: B, slotWarning: B, dupTracking: B, multiBox: B, activeBatch: B, received: [0, 2], slots: [0, 2], po: B, boxMode: B, boxTarget: B };
  const step2 = { missed: [0, 1], rawOffer: B, codeCheck: B, pickStyle: B, notFound: B, needsSize: B, awaiting: B, withBox: B, items: [0, 3] };
  const shipment = [
    { tab: 'recent' },
    ...[...grid(step1Shipment)].map((s) => ({ ...s, step: 1 })),
    ...[...grid({ ...step2, optional: B, sheet: B, boxesOrder: B, counted: [0, 2, 5], expected: [5], poNoList: B, boxHasPairs: B, preSell: B })].map((s) => ({ ...s, step: 2 })),
    ...[...grid({ unresolved: [0, 1], offLabel: B, preSell: B })].map((s) => ({ ...s, step: 3 })),
    ...[...grid({ pairsGone: B, claimLeft: B, pairsMissing: B, boxIssue: B })].map((s) => ({ ...s, step: 4 })),
  ];
  const instore = [
    { tab: 'recent', instore: true }, { step: 1, instore: true },
    ...[...grid(step2)].map((s) => ({ ...s, step: 2, instore: true })),
    ...[...grid({ unresolved: [0, 1] })].map((s) => ({ ...s, step: 3, instore: true })),
    ...[...grid({ boxIssue: B })].map((s) => ({ ...s, step: 4, instore: true })),
  ];
  const rescale = [
    { tab: 'recent', rescale: true }, { step: 1, rescale: true },
    ...[...grid({ heldBox: B, wornVin: B, mismatch: B, refused: B, rowProblem: B, rescanned: [0, 2], items: [0, 1] })].map((s) => ({ ...s, step: 2, rescale: true, withBox: true })),
  ];
  const rescaleOnly = ['This pair has no 1ID', 'Skip this box', 'Skip this 1ID', 'Scan again', 'Box is right, fix the record', 'Finish rescale', 'Set every pair to…'];
  const shipmentOnly = ['Receive against a purchase order', 'No, plain receive', 'Unlink', 'Finish batch', 'Submit box', 'Reopen', 'Everything arrived as declared', 'Problem with one pair?', '＋ Issue on this pair', 'Take it off'];
  const notRescale = ['Review →', 'OK, seen', 'Turn on Raw 1ID stickers', '+ Add issue', '＋ Issue', 'With box'];
  const r = checkReader('Receiving / shipment', { help: receivingHelpFor('receiving'), tour: receivingTourFor('receiving'), master: RECEIVING_HELP, fallback: receivingFallback('receiving'),
    states: shipment, keyOf: receivingHelpKey, labels: [...rescaleOnly, 'Save trip'], screen });
  const i = checkReader('Receiving / in-store', { help: receivingHelpFor('instore'), tour: receivingTourFor('instore'), master: RECEIVING_HELP, fallback: receivingFallback('instore'),
    states: instore, keyOf: receivingHelpKey, labels: [...rescaleOnly, ...shipmentOnly], phrases: ['purchase order', 'pre-sell', 'Pre-sell', 'claim', 'tick them'], screen, own: ['issues_ready'] });
  const x = checkReader('Receiving / rescale', { help: receivingHelpFor('rescale'), tour: receivingTourFor('rescale'), master: RECEIVING_HELP, fallback: receivingFallback('rescale'),
    states: rescale, keyOf: receivingHelpKey, labels: [...shipmentOnly, ...notRescale, 'Save trip'], phrases: ['purchase order', 'Pre-sell', 'claim'], screen });
  expect(Object.keys(receivingHelpFor('receiving')).sort()).toEqual([...r].sort());
  expect(Object.keys(receivingHelpFor('instore')).sort()).toEqual([...i].sort());
  expect(Object.keys(receivingHelpFor('rescale')).sort()).toEqual([...x].sort());
  // Every text of the master belongs to at least one job, and an unknown mode is a shipment.
  for (const k of Object.keys(RECEIVING_HELP)) expect(['receiving', 'instore', 'rescale'].some((m) => receivingHelpFor(m)[k]), k).toBeTruthy();
  expect(receivingHelpFor(undefined)).toBe(receivingHelpFor('receiving'));
  expect(receivingHelpFor('instore').issues_ready.steps.join(' ')).toContain('“Save trip”');
  // In-Store Buying HAS the Review and Issues steps (only Rescale stops at two), so both steps'
  // keys are walked above and both are in its object. Said outright, so it cannot be lost:
  expect(screen).toContain("(isRescale ? [[1, 'Details'], [2, 'Items']]");
  for (const flags of [{}, { unresolved: 1 }]) expect(receivingHelpFor('instore')[receivingHelpKey({ step: 3, instore: true, ...flags })], JSON.stringify(flags)).toBeTruthy();
  expect(receivingHelpKey({ step: 3, instore: true })).toBe('review');
  expect(receivingHelpFor('instore').review).toBe(RECEIVING_HELP.review);
  expect(receivingHelpFor('instore').review_blocked).toBe(RECEIVING_HELP.review_blocked);
  for (const flags of [{}, { boxIssue: true }]) expect(receivingHelpFor('instore')[receivingHelpKey({ step: 4, instore: true, ...flags })], JSON.stringify(flags)).toBeTruthy();
  // WHY the in-store grid leaves the other step-3 / step-4 flags off: each is tied to a line of
  // the screen. If one of these lines changes, the reachable keys change, and this fails.
  for (const line of [
    'const noShipment = isRescale || isInstore;',
    'const isPoReceive = !!receivingPo && !noShipment',                          // no sheet, no "off label" from an order
    'if (receivingPo || noShipment || isRescale || !onlineTracksKey) { setOnlineByTrack(new Map())',   // no online order to be off
    ': (!noShipment && header.preSell === true',                                 // no pre-sell
    'const evidenceApplies = !noShipment && !handCarried;',                      // no claim photos
    'const pairIssuesApply = !isInstore && !isRescale;',                         // no "pair that is gone" / "which pair"
    'const issuePairsApply = !isInstore && !isRescale && cartUnits.length > 0;', // no "Problem with one pair?" box
  ]) expect(screen.includes(line), line).toBeTruthy();
  // The “＋ Issue” on a pair of the Review step is NOT behind those flags: it is drawn for any
  // pair that has its 1ID, in every job with a Review step. So the master `review` is true for in-store.
  expect(screen).toMatch(/\{vin && \(\s*<button type="button" className=\{`recv-unit-issue/);
});

test('Recount: a counter does not get the text of the Close tab (wording and keys only)', () => {
  const stages = [null, { kind: 'new', reason: 'x' }, { kind: 'new', reason: 'old_stock', shoe: {} }, { kind: 'new', reason: 'old_stock', shoe: { sku: 'A' } },
    { kind: 'new', reason: 'old_stock', shoe: { sku: 'A', size: '9' } }, { kind: 'new', reason: 'old_stock', shoe: { sku: 'A', size: '9' }, again: true },
    { kind: 'already' }, { kind: 'already', box: { sku: 'A' } }, ...['check', 'mismatch', 'returned', 'soldother', 'issue', 'swap', 'conflict', 'vinfix', 'gs'].map((kind) => ({ kind }))];
  const held = [null, { typed: true, box: {} }, { typed: true, box: { size: '9' } }, { box: { sku: 'A' } }, { box: {} }];
  const lasts = ['', 'pick_location', 'partial', 'finish_first', 'sticker_first', 'two_boxes', 'not_a_code', 'not_a_pair'];
  const counter = [...grid({ tab: ['count', 'progress'], open: B, site: ['', 'main'], stage: stages, heldBox: held, noBoxNext: B, noBoxPair: B, asideOpen: B, last: lasts })];
  const help = recountHelpFor(false);
  for (const s of counter) expect(help[recountHelpKey(s)], JSON.stringify(s)).toBeTruthy();
  expect(help.close).toBeUndefined();
  expect(Object.keys(help)).toEqual(Object.keys(RECOUNT_HELP).filter((k) => k !== 'close'));
  for (const k of Object.keys(help)) expect(help[k] === RECOUNT_HELP[k], k).toBeTruthy();   // the very same texts
  expect(recountHelpFor(true)).toBe(RECOUNT_HELP);
  // Nothing a counter can open names the admin's tab or its buttons.
  const all = JSON.stringify(help) + JSON.stringify(Object.keys(help).flatMap((k) => recountTour(k)));
  for (const words of ['Undo the close', 'type CLOSE', 'Discard', 'Close the count']) expect(all.includes(words), words).toBeFalsy();
  const screen = src('src/screens/Recount.jsx');
  expect(screen).toContain("...(admin ? [['close', 'Close the count']] : [])");   // the tab is the admin's
  expect(screen).toContain('help={recountHelpFor(admin)}');
});

// ---------------------------------------------------------------------------------------------
// The browser: "Every situation" as the restricted reader lists that reader's titles, and no other.
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const down = json({ ok: false, error: 'Server is down.' }, 500);
const titles = (help) => Object.values(help).map((h) => h.title);

async function everySituation(page, help, { fab = 'page-guide', all = 'page-guide-all' } = {}) {
  await page.getByTestId(fab).click();
  await page.getByTestId(all).click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toBeVisible();
  const rows = (await sheet.locator('.rcn-help-row').allTextContents()).map((t) => t.replace(/[+−]$/, ''));
  expect(rows).toEqual(titles(help));
  return sheet;
}

test('Inbound Issues: the warehouse sees only its own situations', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const row = { id: 990201, status: 'open', scope: 'shipment', type: 'shortfall', order_source: 'supplier', supplier: 'E2E Reader Supplier',
    description: 'Two pairs short.', expected_count: 12, received_count: 10, created_at: '2026-12-29T15:00:00Z', updated_at: '2026-12-29T15:00:00Z', photos: [] };
  await page.route('**/api/inbound-issues/list*', (route) => route.fulfill(json({ ok: true, rows: [row], counts: { open: 1 }, sources: { supplier: 1, online: 0 }, suppliers: [], canWork: false, me: null, assignees: [] })));
  await page.goto('/inbound-issues');
  await expect(page.locator('#case-990201')).toBeVisible();
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'wh');
  const sheet = await everySituation(page, inboundIssuesHelpFor(false));
  await expect(sheet).not.toContainText('An urgent case is waiting to be taken.');
  await expect(sheet).not.toContainText('New cases are waiting for an owner.');
  // The shared "resolved" text is the warehouse's: no Reopen.
  await sheet.getByRole('button', { name: /These cases are resolved\./ }).click();
  await expect(sheet.locator('[data-help="resolved"]')).toContainText('Still owed');
  await expect(sheet.locator('[data-help="resolved"]')).not.toContainText('Reopen');
});

test('Rescale Requests: the warehouse sees only the counter’s situations, and a full list says "up to 500"', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const req = (n) => ({ id: 991000 + n, sku: `E2E-RDR-${n}`, sku_all: `E2E-RDR-${n}`, name: `E2E Reader Shoe ${n}`, reason: 'recount', price: null, status: 'open',
    sizes: [{ size: '9', qty: 1 }], actual_sizes: null, listing: null, requested_by: 'E2E PH', created_at: '2026-12-29T15:00:00Z', vins: [] });
  await page.route('**/api/rescale-requests/list*', (route) => route.fulfill(json({ ok: true, requests: Array.from({ length: 500 }, (_, n) => req(n)) })));
  await page.goto('/rescalereq?status=all');
  await expect(page.getByTestId('rc-capped')).toContainText('This list shows up to 500 requests');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'capped');
  const sheet = await everySituation(page, rescaleReqHelpFor({ canAudit: true }));
  await expect(sheet).not.toContainText('A counted request is waiting for you.');
  await expect(sheet).not.toContainText('This form asks the warehouse to count one shoe.');
});

test('Batches: the PH team sees only a reader’s situations', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/batches/list*', (route) => route.fulfill(down));
  await page.route('**/api/batches/open-list*', (route) => route.fulfill(down));
  await page.goto(PH_PATHS.batches);
  await expect(page.getByTestId('batch-list-error')).toBeVisible();
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'list_error');
  const sheet = await everySituation(page, batchesHelpFor({ readOnly: true, canAudit: true }));
  await expect(sheet).not.toContainText('This batch is open.');
  await expect(sheet).not.toContainText('This batch is finished.');
  await expect(sheet).toContainText('You can read this batch.');
});

test('Inventory: the PH team sees only the view’s situations', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/items/query*', (route) => route.fulfill(json({ ok: true, rows: [], totals: { count: 0, totalCost: 0, byStatus: {} }, capped: false })));
  await page.goto(`${PH_PATHS.inventory}?period=all`);
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'empty');
  const sheet = await everySituation(page, inventoryHelpFor(false));
  await expect(sheet).not.toContainText('You picked a new status, but it is not saved yet.');
  await expect(sheet).not.toContainText('This page finds any pair that we hold.');
  await expect(sheet).toContainText('You can look up pairs here. You cannot change their status.');
});

test('Scan History: the PH team is not sent to Stock Check', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/items/my-scans*', (route) => route.fulfill(down));
  await page.goto(PH_PATHS.myscans);
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'load_error');
  const sheet = await everySituation(page, myScansHelpFor(false));
  await sheet.getByRole('button', { name: /No count was made in this period\./ }).click();
  await expect(sheet.locator('[data-help="counts_empty"]')).toContainText('Check the dates and the box “Whose”.');
  await expect(sheet.locator('[data-help="counts_empty"]')).not.toContainText('Count this size');
});

test('No Box: the PH team sees only a viewer’s situations', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/items/no-box*', (route) => route.fulfill(down));
  await page.goto(PH_PATHS.nobox);
  await expect(page.getByTestId('nobox-load-error')).toBeVisible();
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'load_error');
  const sheet = await everySituation(page, noBoxHelpFor(false));
  await expect(sheet).not.toContainText('Give each pair in the queue a box.');
  await expect(sheet).not.toContainText('Box found');
});

test('Scan Out and Move Shoe: a warehouse account has no text about “Everyone”', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/scan-out*', (route) => (route.request().method() === 'GET' ? route.fulfill(down) : route.continue()));
  await page.goto('/scan-out');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'load_error');
  let sheet = await everySituation(page, scanOutHelpFor(false));
  await expect(sheet).not.toContainText('The list shows everyone’s scans today.');
  await page.route('**/api/move-shoe*', (route) => (route.request().method() === 'GET' ? route.fulfill(down) : route.continue()));
  await page.route('**/api/inbound-sites*', (route) => (route.request().method() === 'GET' ? route.fulfill(down) : route.continue()));
  await page.goto('/move-shoe');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'sites_failed');
  sheet = await everySituation(page, moveShoeHelpFor(false));
  await expect(sheet).not.toContainText('The list shows everyone’s moves today.');
});

test('Rescale Stock and In-Store Buying: each job lists only its own situations', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/rescale');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'rescale_details');
  let sheet = await everySituation(page, receivingHelpFor('rescale'));
  await expect(sheet).not.toContainText('You are receiving against a purchase order.');
  await expect(sheet).not.toContainText('Start an in-store buying trip.');
  await page.goto('/instore');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'instore_trip');
  sheet = await everySituation(page, receivingHelpFor('instore'));
  await expect(sheet).not.toContainText('Scan the box barcode, then the 1ID sticker.');
  await expect(sheet).not.toContainText('Take the photos for the claim first.');
});

test('In-Store Buying: the "?" follows the trip through Review and Issues, with texts that fit what is on the screen', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/sku-search', (route) => route.fulfill(json({ ok: true, product: { name: 'E2E Reader Trip Shoe', sku: 'E2E-RDR-TRIP', image: '', source: 'manual', scannedSize: '9', sizes: ['9', '9.5'] } })));
  await page.goto('/instore');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'instore_trip');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(fab).toHaveAttribute('data-help', 'items_empty');
  await page.locator('.scanbar input').first().fill('E2E-RDR-TRIP');
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('.recv-item[data-sku="E2E-RDR-TRIP"]')).toBeVisible({ timeout: 15_000 });
  await expect(fab).toHaveAttribute('data-help', 'items_ready');
  // Review: the key is `review`, it is one of in-store's texts, and the button it names is there.
  await page.getByRole('button', { name: 'Review →' }).click();
  await expect(fab).toHaveAttribute('data-help', 'review');
  await page.locator('.review-size-row .recv-caret-btn').first().click();
  await expect(page.locator('.recv-unit-issue').first()).toHaveText('＋ Issue');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  // Issues: in-store's own text. No "Problem with one pair?" box here, and the button says "Save trip".
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(fab).toHaveAttribute('data-help', 'issues_ready');
  await expect(page.locator('[data-issue-vin-add]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Add issue' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save trip' })).toBeVisible();
  const sheet = await everySituation(page, receivingHelpFor('instore'));
  await sheet.getByRole('button', { name: /Report any problem, then save\./ }).click();
  await expect(sheet.locator('[data-help="issues_ready"]')).toContainText('Press “Save trip” at the bottom.');
  await expect(sheet.locator('[data-help="issues_ready"]')).not.toContainText('Problem with one pair?');
  // Nothing is saved: leave the page (it asks about the unsaved trip).
  page.on('dialog', (d) => d.accept().catch(() => {}));
  await page.goto('/', { waitUntil: 'commit' }).catch(() => {});
});

test('Recount: a counter’s "Every situation" has no Close tab', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/recount', (route) => (route.request().method() === 'GET' ? route.fulfill(json({ ok: true, recount: null, progress: null })) : route.continue()));
  await page.goto('/recount');
  await expect(page.getByTestId('rcn-help')).toHaveAttribute('data-help', 'no_count');
  const sheet = await everySituation(page, recountHelpFor(false), { fab: 'rcn-help', all: 'rcn-tour-all' });
  await expect(sheet).not.toContainText('This is the Close tab. It is for admins.');
  await expect(sheet).toContainText('This is the Progress tab.');
});
