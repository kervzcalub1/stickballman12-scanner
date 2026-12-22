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
