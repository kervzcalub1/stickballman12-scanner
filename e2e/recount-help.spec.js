// The "?" guide on the Recount page picks its text from what the screen shows (pure rules,
// no server): src/lib/recountHelp.js. Every key the screen can produce must have a text.
import { test, expect } from '@playwright/test';
import { RECOUNT_HELP, recountHelpKey, refusalHelpKey, recountTour } from '../src/lib/recountHelp.js';

const base = { tab: 'count', open: true, site: 'manheim' };

test('recount help: the situation on screen decides the text', () => {
  expect(recountHelpKey({ ...base, open: false })).toBe('no_count');
  expect(recountHelpKey({ ...base, site: '' })).toBe('pick_location');
  expect(recountHelpKey(base)).toBe('ready');
  expect(recountHelpKey({ ...base, heldBox: { upc: '1', box: { sku: 'A' } } })).toBe('box_held');
  expect(recountHelpKey({ ...base, heldBox: { upc: '1', box: null } })).toBe('box_unknown');
  expect(recountHelpKey({ ...base, noBoxNext: true })).toBe('no_barcode_on');
  expect(recountHelpKey({ ...base, noBoxPair: true, noBoxNext: true })).toBe('no_box_on');
  expect(recountHelpKey({ ...base, heldBox: { typed: true, box: { sku: 'A', size: '' } } })).toBe('typed_size');
  expect(recountHelpKey({ ...base, heldBox: { typed: true, box: { sku: 'A', size: '9' } } })).toBe('typed_ready');
  expect(recountHelpKey({ ...base, asideOpen: true })).toBe('aside');
  for (const kind of ['check', 'mismatch', 'returned', 'soldother', 'issue', 'swap', 'conflict', 'vinfix', 'gs']) expect(recountHelpKey({ ...base, stage: { kind } })).toBe(kind);
  expect(recountHelpKey({ ...base, stage: { kind: 'already' } })).toBe('already');
  expect(recountHelpKey({ ...base, stage: { kind: 'already', box: { sku: 'B' } } })).toBe('already_box');
  expect(recountHelpKey({ ...base, stage: { kind: 'new', reason: 'wrong_sticker', shoe: {} } })).toBe('new_sticker');
  expect(recountHelpKey({ ...base, stage: { kind: 'new', reason: 'old_stock', shoe: {} } })).toBe('blank_unknown');
  expect(recountHelpKey({ ...base, stage: { kind: 'new', reason: 'old_stock', shoe: { sku: 'A' } } })).toBe('blank_size');
  expect(recountHelpKey({ ...base, stage: { kind: 'new', reason: 'old_stock', shoe: { sku: 'A', size: '9' } } })).toBe('blank_confirm');
  expect(recountHelpKey({ ...base, stage: { kind: 'new', reason: 'old_stock', again: true, shoe: { sku: 'A', size: '9' } } })).toBe('blank_again');
  // a card on screen wins over an older refusal; a refusal wins over the idle state
  expect(recountHelpKey({ ...base, stage: { kind: 'mismatch' }, last: 'sticker_first' })).toBe('mismatch');
  expect(recountHelpKey({ ...base, heldBox: { upc: '1', box: { sku: 'A' } }, last: 'two_boxes' })).toBe('two_boxes');
  expect(recountHelpKey({ ...base, tab: 'progress', stage: { kind: 'mismatch' } })).toBe('progress');
  expect(recountHelpKey({ ...base, tab: 'close' })).toBe('close');
});

test('recount help: a refusal on the screen maps to its own text, and every text is complete', () => {
  expect(refusalHelpKey('recount_box_first')).toBe('sticker_first');
  expect(refusalHelpKey('partial_code')).toBe('partial');
  expect(refusalHelpKey('recount_answer_first')).toBe('finish_first');
  expect(refusalHelpKey('recount_no_location')).toBe('pick_location');
  expect(refusalHelpKey('recount_refused', 'You already scanned a box. Scan the sticker on it')).toBe('two_boxes');
  expect(refusalHelpKey('recount_refused', 'That is not a box barcode and it is not a sticker.')).toBe('not_a_code');
  for (const [k, h] of Object.entries(RECOUNT_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
  }
});

test('recount help: every situation has a walkthrough, each step names what it lights up', () => {
  for (const k of Object.keys(RECOUNT_HELP)) {
    const steps = recountTour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    for (const st of steps) {
      expect(typeof st.sel === 'string' && st.sel.length > 0, `${k}: selector`).toBeTruthy();
      expect(st.hl && st.title && st.points.length > 0, `${k}: ${st.sel}`).toBeTruthy();
    }
  }
  expect(recountTour('mismatch').map((s) => s.hl)).toEqual(['What the BOX says', 'What the STICKER says', 'Scan again', 'The box is right. Fix our record.', 'This sticker belongs to another pair']);
  // every text ends as a sentence: no fragments (owner's rule)
  for (const [k, h] of Object.entries(RECOUNT_HELP)) for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(/[.?!”]$/.test(t), `${k}: ${t}`).toBeTruthy();
  for (const k of Object.keys(RECOUNT_HELP)) for (const st of recountTour(k)) for (const t of [st.title, ...st.points]) expect(/[.?!”]$/.test(t), `${k}: ${t}`).toBeTruthy();
  expect(recountTour('sticker_first')[0].hl).toBe('The message');
});

// Owner, 2026-12-31: the count reads a box from the catalogue first (Nike, then StockX, then our
// Railway server), and from our own pairs only after it. Barcode 194500875005 is a 12 on Nike's
// feed; six pairs of ours were saved under it as 12.5, and the count kept saying 12.5.
test('recount box: the catalogue is asked first, most trusted source first, our own pairs after it', async () => {
  const { boxFromSources } = await import('../src/lib/recount.js');
  const { resolveUpcTrusted } = await import('../api/upc-search.js');
  const own = { sku: '315122-111', size: '12.5', name: 'Nike Air Force 1', image: 'o.jpg' };
  // another size on our pairs: the catalogue wins, and what we hold is carried along
  expect(boxFromSources({ catalogue: { sku: 'CW2288-111', size: '12', via: 'nike' }, own }))
    .toMatchObject({ sku: 'CW2288-111', size: '12', via: 'nike', ownSays: { sku: '315122-111', size: '12.5' } });
  // the same size under another style code: our code is kept, so the pairs stay together
  expect(boxFromSources({ catalogue: { sku: 'CW2288-111', size: '12.5', via: 'nike' }, own })).toMatchObject({ sku: '315122-111', size: '12.5', via: 'nike' });
  expect(boxFromSources({ catalogue: { sku: 'CW2288-111', size: '12', via: 'stockx' } })).toMatchObject({ sku: 'CW2288-111', size: '12', via: 'stockx' });
  // no catalogue answer, or one with no size: our own pairs; then the size-less answers
  expect(boxFromSources({ own })).toMatchObject({ sku: '315122-111', size: '12.5', via: 'stock' });
  expect(boxFromSources({ catalogue: { sku: 'CW2288-111', size: null, via: 'stockx' }, own })).toMatchObject({ sku: '315122-111', size: '12.5', via: 'stock' });
  expect(boxFromSources({ catalogue: { sku: 'CW2288-111', size: null, via: 'stockx' } })).toMatchObject({ sku: 'CW2288-111', size: null });
  expect(boxFromSources({ alias: { sku: 'CW2288-111' } })).toMatchObject({ sku: 'CW2288-111', size: null, via: 'alias' });
  expect(boxFromSources({})).toBeNull();

  // The order: the first source that names shoe AND size answers; later ones are not asked.
  const asked = [];
  const src = (via, r) => [via, async () => { asked.push(via); if (r instanceof Error) throw r; return r; }];
  const a = await resolveUpcTrusted('1', [src('nike', { sku: 'CW2288 111', scannedSize: '12' }), src('stockx-official', { sku: 'X', scannedSize: '9' }), src('stockx', null)]);
  expect(a).toMatchObject({ sku: 'CW2288-111', scannedSize: '12', via: 'nike' });
  expect(asked).toEqual(['nike']);
  // Nike does not know it (not a Nike shoe): StockX answers; our Railway server is not asked.
  asked.length = 0;
  expect(await resolveUpcTrusted('2', [src('nike', null), src('stockx-official', { sku: 'IE1234', scannedSize: '10' }), src('stockx', { sku: 'ZZ', scannedSize: '1' })]))
    .toMatchObject({ sku: 'IE1234', scannedSize: '10', via: 'stockx-official' });
  expect(asked).toEqual(['nike', 'stockx-official']);
  // A source that is down, and one that names no size, do not stop the chain; the Railway server is last.
  asked.length = 0;
  expect(await resolveUpcTrusted('3', [src('nike', new Error('down')), src('stockx-official', { sku: 'AB1', scannedSize: null }), src('stockx', { sku: 'AB1', scannedSize: '8' })]))
    .toMatchObject({ scannedSize: '8', via: 'stockx' });
  expect(asked).toEqual(['nike', 'stockx-official', 'stockx']);
  expect(await resolveUpcTrusted('4', [src('nike', null), src('stockx-official', { sku: 'AB1', scannedSize: null }), src('stockx', null)])).toMatchObject({ sku: 'AB1', scannedSize: null, via: 'stockx-official' });
  expect(await resolveUpcTrusted('5', [src('nike', null), src('stockx', null)])).toBeNull();
});
