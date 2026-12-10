// The receipt: evidence, then lines.
//
// Two separate things, deliberately not one button. The FILE is the evidence — it is
// uploaded and kept whatever happens next, because "a receipt was received" is a
// closing condition on its own. The LINES are a reading of that file, and a reading can
// be wrong, so they land in an editable table and nothing is committed until a person
// has looked at them.
//
// Four ways to get the lines out, in the order they cost anything:
//   · email  — the buyer types the order / transaction number and the server finds the shop's
//              own email in the ordering mailboxes and parses it. Exact, and the email itself
//              is filed as the receipt. (`api/cart/receipt-email`)
//              It also happens BY ITSELF: an uploaded or pasted receipt that prints an order
//              number is looked up by it (`autoFind`), and when the shop's email is there its
//              lines take the place of the photo's reading — one tap puts the upload's back.
//   · paste  — the buyer copies the order email or the web receipt. Free, exact.
//   · PDF    — pdfjs pulls the text layer out, the same machinery the PO manifest
//              import already uses. Free, exact when the PDF isn't a scan.
//   · photo  — tesseract OCR on a snap of a paper receipt. Free but rough: thermal
//              paper, creases, a car park. This is exactly why the table is editable.
//
// The two totals are both shown and neither is silently chosen: what the rows add up to
// and what the receipt SAYS. On a shop receipt they differ by the tax, and that gap is
// the difference between "we read this receipt" and "we read most of it".
import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api.js';
import { lazyImport } from '../lib/chunkLoad.js';
import { textFromPdf } from '../lib/pdfText.js';
import { PriceInput, copyToClipboard } from './common.jsx';
import { parseReceipt, compareReceiptToApproved, RECEIPT_CHATGPT_PROMPT } from '../lib/receiptParse.js';
import { receiptCheckSentence, checkReceiptRead } from '../lib/receiptCheck.js';
import { AUTO_FIND_MIN } from '../lib/receiptOrderNumber.js';
import { receiptAfterRemoval } from '../lib/buycartRules.js';
import { estDate, estClock, estToday } from '../lib/format.js';

const money = (n) => (n == null ? '—' : `$${(Number(n) || 0).toFixed(2)}`);

// Every row a MACHINE produced starts unchecked, and the save button waits for a person
// to tick each one. A reader fails cleanly — a well-formed row with a plausible code and
// a plausible price — and on a money screen a plausible wrong number is the worst
// output there is. The totals check catches the sum; it cannot catch a size 8 read as
// a 9. A row somebody typed in by hand is checked by construction.
const unchecked = (rows) => rows.map((r) => ({ ...r, ok: r.source === 'manual' }));

// How long a read usually takes, so the bar can move while nothing else on screen does.
// A guess, deliberately generous: the email lookup is two mailbox searches and a
// handful of catalogue calls on the Make side (measured 14–16 s), the vision read a
// few seconds, a PDF's text is local.
const EXPECTED_MS = { email: 18_000, ai: 9_000, ocr: 20_000, pdf: 3_000, upload: 4_000, upc: 12_000 };
const BUSY_LABEL = {
  email: 'Searching the ordering mailboxes for that number',
  ai: 'Reading the receipt',
  ocr: 'Reading the photo',
  pdf: 'Reading the PDF',
  upload: 'Uploading the file',
  upc: 'Looking up each UPC for its style code and size',
};
/** A bar that moves: real progress when the reader reports one, elapsed-time otherwise. */
function ReadProgress({ stage, percent }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    const t0 = Date.now();
    const t = setInterval(() => setElapsed(Date.now() - t0), 250);
    return () => clearInterval(t);
  }, [stage]);
  if (!stage || !BUSY_LABEL[stage]) return null;
  const expected = EXPECTED_MS[stage] || 10_000;
  // Never reaches the end on its own — a bar that hits 100% and sits there reads as
  // "finished and broken". The real result replaces it.
  const pct = percent > 0 ? Math.min(99, percent) : Math.min(95, Math.round((elapsed / expected) * 95));
  const secs = Math.floor(elapsed / 1000);
  return (
    <div className="bc-readprog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={BUSY_LABEL[stage]}>
      <div className="bc-readprog-bar"><div className="bc-readprog-fill" style={{ width: `${pct}%` }} /></div>
      <div className="muted sm bc-readprog-text">
        {BUSY_LABEL[stage]}… {secs > 0 ? `${secs}s` : ''}
        {stage === 'email' && secs >= 10 ? ' · usually 10–20 s' : ''}
        {stage === 'email' && secs >= 30 ? ' · still going — Make allows up to 40 s' : ''}
      </div>
    </div>
  );
}
const FLAG_LABEL = {
  bought_unapproved: 'bought but never approved',
  approved_not_bought: 'approved but not on the receipt',
  qty_differs: 'a different quantity from what was approved',
};

/**
 * Make a phone photo of a thermal receipt legible to OCR.
 *
 * A receipt photographed on a desk is a narrow strip of small grey-on-grey text inside a
 * big frame of wood grain, and tesseract reported the one that prompted this at ~132 DPI
 * — far under what it needs. Straight off the camera it read NOTHING; grey-scaled,
 * upscaled and thresholded it recovered several rows of the same photo. Measured, not
 * assumed: the two were run against the same image and the same parser.
 *
 * Canvas only, no new dependency, and it hands back the ORIGINAL file if anything here
 * fails — a preprocessing step that can break the upload is worse than a blurry read.
 */
async function sharpenForOcr(file) {
  try {
    const bmp = await createImageBitmap(file);
    // 3× the long edge, capped: past ~4000px tesseract slows sharply for no more accuracy,
    // and a phone photo is already several megapixels.
    const scale = Math.min(3, Math.max(1, 3600 / Math.max(bmp.width, bmp.height)));
    const w = Math.round(bmp.width * scale); const h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    // Grey-scale, then push toward black and white around mid-grey. Thermal print is
    // low-contrast by nature and the paper picks up the colour of whatever it is lying
    // on; flattening both is most of what makes the digits separable.
    for (let i = 0; i < d.length; i += 4) {
      const g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
      const v = g > 145 ? 255 : g < 105 ? 0 : g;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    return blob || file;
  } catch { return file; }
}

async function textFromImage(file, onProgress) {
  const { default: Tesseract } = await lazyImport(() => import('tesseract.js'));
  const prepared = await sharpenForOcr(file);
  const { data } = await Tesseract.recognize(prepared, 'eng', {
    logger: (m) => { if (m.status === 'recognizing text') onProgress(Math.round(m.progress * 100)); },
  });
  return data?.text || '';
}

// TWO permissions, not one, because they are two different acts.
//
// `canUpload` is attaching EVIDENCE — a photo of a till receipt. It is safe, it is the
// thing that most often needs doing from a phone by whoever happens to have the paper,
// and holding it back is how a request sits waiting on one person. The buyer, the PH
// team, the warehouse and admin can all do it; the server re-checks and scopes a buyer
// to their own request.
//
// `canEdit` is stating WHAT THE RECEIPT SAYS — the total the whole reconciliation then
// runs against, and the lines the purchase order is raised from. That is a claim about
// money, so it stays with the buyer, either desk, or the auditor.
export function BuyCartReceipt({ cart, canUpload, canEdit, canRemove, onChanged, onSignOut }) {
  // Rows ticked to come off the receipt, and why. Nothing moves until the button.
  const [ticked, setTicked] = useState(() => new Set());
  // Reading a receipt that already has saved lines: the current lines open for editing and
  // the ways to read it are offered. Nothing changes on the server until Save.
  const [rereading, setRereading] = useState(false);
  const [removeWhy, setRemoveWhy] = useState('');
  const [text, setText] = useState('');
  const [rows, setRows] = useState(null);
  const [statedTotal, setStatedTotal] = useState('');
  // The receipt's OWN breakdown. Kept apart from the rows' sum on purpose: what the
  // lines add up to and what the shop says the goods cost are two different claims, and
  // the screen has always shown both rather than choosing.
  const [subtotal, setSubtotal] = useState('');
  const [tax, setTax] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  // Two taps to remove, without a native dialog: the row itself asks. `window.confirm`
  // is the same wrong tool as `window.prompt` — unstyleable, and it reads as the browser
  // asking rather than the app.
  const [confirming, setConfirming] = useState(null);
  // What the receipt's own arithmetic says about the reading — shown whether it agreed
  // or not, because "we checked and it adds up" is a much stronger thing to hand a
  // reviewer than silence.
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  async function copyPrompt() {
    if (await copyToClipboard(RECEIPT_CHATGPT_PROMPT)) { setCopied(true); setTimeout(() => setCopied(false), 2500); }
    else setErr('Could not copy from this browser. Open “A receipt with no style code on it” below: the whole prompt is there to select and copy.');
  }
  // The order number off the shop's email. A string, never a number: a leading zero is
  // part of it, and adidas / Nike numbers carry letters and dashes.
  const [txn, setTxn] = useState('');
  // Which days of mail the number is looked for in (EST, both included). It starts at the day the
  // request was opened, through today: the receipt cannot be older than its request, and a short
  // window is a quicker search. Nothing inside it → the server looks in every date by itself.
  const opened = cart.created_at ? estDate(cart.created_at) : '';
  const [mailFrom, setMailFrom] = useState(opened);
  const [mailTo, setMailTo] = useState(() => estToday());
  const mailDates = useRef({}); mailDates.current = { from: mailFrom, to: mailTo };
  // Which email was read — shown above the rows so a wrong match ("that's the tracking
  // email, not the receipt") is caught by the person who knows, before anything is saved.
  const [emailHit, setEmailHit] = useState(null);

  const files = (cart.files || []).filter((f) => f.kind === 'receipt');
  const committed = cart.receiptLines || [];
  const filedEmail = [...files].reverse().find((f) => String(f.content_type || '').startsWith('text/')) || null;
  const approved = (cart.lines || []).filter((l) => l.status === 'approved');
  const diffs = compareReceiptToApproved(committed, approved);
  const removed = cart.removedReceiptLines || [];
  // The same rules `cart/receipt` enforces, so nobody edits a list only to be refused at Save.
  const whyNoReread = !['funded', 'receipted'].includes(cart.status)
    ? 'This receipt has been audited, so it can’t be read again.'
    : removed.length > 0 ? 'Put the removed shoes back to read this receipt again.'
      : cart.po_id ? 'The order was raised from this receipt, so it can’t be read again. An auditor or approver can take off shoes that aren’t ours.'
        : null;
  // The lines were checked when they were saved, so they open ticked.
  function startReread() {
    newRead();
    setRows(committed.map((r) => ({
      sku: r.sku || '', size: r.size || '', qty: r.qty, name: r.name || '',
      unitPrice: r.unit_price, totalPrice: r.total_price, source: r.source || 'manual', ok: true,
    })));
    setStatedTotal(cart.receipt_total == null ? '' : String(cart.receipt_total));
    setSubtotal(cart.receipt_subtotal == null ? '' : String(cart.receipt_subtotal));
    setTax(cart.receipt_tax == null ? '' : String(cart.receipt_tax));
    setNote(''); setErr(''); setEmailHit(null); setRereading(true);
  }
  const printedTotal = cart.receipt_printed_total ?? cart.receipt_total;
  // Live preview, from the figures as printed: the same sum the server does.
  const preview = ticked.size > 0 ? receiptAfterRemoval({
    total: printedTotal, lines: [...committed, ...removed],
    removedIds: [...removed.map((r) => r.id), ...ticked],
  }) : null;

  async function removeTicked() {
    setBusy('remove'); setErr('');
    try {
      await api.cartReceiptRemove(cart.id, [...ticked].map(Number), removeWhy.trim());
      setTicked(new Set()); setRemoveWhy('');
      onChanged();
    } catch (ex) { if (ex.unauthorized) return onSignOut(); setErr(ex.message); }
    finally { setBusy(''); }
  }
  async function putBack(id) {
    setBusy(`back${id}`); setErr('');
    try { await api.cartReceiptRestore(cart.id, [Number(id)]); onChanged(); }
    catch (ex) { if (ex.unauthorized) return onSignOut(); setErr(ex.message); }
    finally { setBusy(''); }
  }
  const rowsTotal = rows ? Math.round(rows.reduce((n, r) => n + (Number(r.totalPrice) || 0), 0) * 100) / 100 : 0;
  // Blank is ABSENT, not zero — the difference between "no tax was charged" and "nobody
  // read the tax", which is the same distinction the stored columns keep.
  const numOrNull = (v) => (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const subN = numOrNull(subtotal); const taxN = numOrNull(tax); const totalN = numOrNull(statedTotal);
  const rowsMatch = subN != null && Math.abs(rowsTotal - subN) <= 0.02;
  const sumsUp = subN != null && taxN != null && totalN != null && Math.abs((subN + taxN) - totalN) <= 0.02;

  function read(t, source) {
    if (saving) return;      // a save is on its way: what is on screen is what is being saved
    const mine = newRead();
    setEmailHit(null);          // this reading is not from an email, whatever the last one was
    // Clearing it matters: a note left over from a previous AI read would sit above a
    // hand-pasted table claiming its figures had been checked.
    setNote('');
    const parsed = parseReceipt(t, { source });
    setRows(unchecked(parsed.rows));
    // The receipt's own total is what the cards were actually charged, so it is what the
    // reconciliation must run against — prefilled, and still editable.
    setStatedTotal(parsed.statedTotal != null ? String(parsed.statedTotal) : String(parsed.total || ''));
    // The text parser reads the total but not the breakdown, so these are cleared rather
    // than left showing figures from a previous read of a different receipt.
    setSubtotal(''); setTax('');
    // Written in the paste format (receiptParse.js): it states its own subtotal and tax, it
    // can be checked against itself, and its UPC-only lines still need their style codes.
    if (parsed.format) { readFormat(parsed); return; }
    // The receipt prints its order number: look for the shop's own email by it.
    autoFind(parsed.orderNumber, mine);
    if (!parsed.rows.length) {
      setErr(source === 'ocr'
        // Naming the cause, because the fix is in the photographer's hands and no amount
        // of retrying the same picture will help. Measured on a real one: the receipt
        // filling the frame is the whole difference between this and a clean read.
        ? 'Nothing on that photo looked like a purchased item. Retake it with the receipt filling the frame — flat, straight on, no desk around it — or paste the text instead.'
        : 'Nothing on that looked like a purchased item. Check the text, or add the lines by hand.');
    } else if (source === 'ocr' && parsed.statedTotal == null) {
      // Rows but no "Total:" line is the signature of a HALF-read photo, and half a
      // receipt is more dangerous than none — it looks like it worked. Say so while the
      // person still has the paper in front of them.
      setErr(`Read ${parsed.rows.length} line${parsed.rows.length === 1 ? '' : 's'} but couldn’t find the receipt’s own total, which usually means the photo was only partly readable. Check every row against the paper before saving.`);
    } else setErr('');
  }

  // Which read the review table belongs to. A UPC lookup answers seconds later; by then the
  // person may have edited a row, removed one, cancelled, or read something else. Its answer is
  // only ever MERGED into the rows of the read that asked, never laid over the table.
  const readNo = useRef(0);
  // A UPC lookup is out. Its OWN flag, not `busy` (which the next upload or save would take over):
  // while it is true the review table is locked — no edits, no ticks, no rows added or removed, no
  // save, no upload — so the answer always lands on exactly the rows that were asked about. It
  // takes a few seconds; Cancel is the one thing left, and it drops the answer.
  const [looking, setLooking] = useState(false);
  // A save is on its way. Its own flag for the same reason: `busy` is one slot that the next
  // action (an email search, an upload) overwrites, and nothing may be read in until the save is back.
  const [saving, setSaving] = useState(false);
  const held = looking || saving;       // the review on screen is spoken for: no other reader may start
  // EVERY reader that fills the review table starts here: whatever was on its way for the previous
  // read (a UPC answer above all) no longer has a table to land on. One receipt on screen at a time —
  // its rows, its totals and its source always come from the same read.
  const rowsNow = useRef(null); rowsNow.current = rows;
  // What the reading on screen says about ITSELF — lines left out, lines past the cap, the receipt's
  // own NOTE. Its own line, not `err`: any later message (an email that found nothing, a failed
  // lookup) would overwrite it there, and it must stay for as long as these rows do.
  const [readSaid, setReadSaid] = useState('');
  const newRead = () => { readNo.current += 1; touched.current = false; setLooking(false); setReadSaid(''); setAuto(null); return readNo.current; };
  // The person has worked on the rows on screen (edited, ticked, added, removed). An email that
  // turns up after that is OFFERED, never laid over their work.
  const touched = useRef(false);
  const savingNow = useRef(false); savingNow.current = saving;
  // The receipt found its own email: { number, state: 'searching' | 'used' | 'ready' | 'none' | 'empty' | 'failed' | 'kept', from?, email? }.
  // 'ready' = found, with lines, but the person was already working on the rows: `email` waits for a tap.
  // `from` is the upload's own reading, kept so one tap puts it back.
  const [auto, setAuto] = useState(null);
  const shown = useRef({}); shown.current = { rows, statedTotal, subtotal, tax, note, readSaid };
  /**
   * An uploaded / pasted receipt printed an order number: look for the shop's email by it, without
   * being asked. The email is exact where a photo is a reading, so when it is there and has lines
   * it becomes the receipt on screen — said plainly, with the upload's reading one tap away. No
   * email, or one with nothing on it, changes nothing on screen. `mine` is the read that asked: if
   * the person has read, saved or cancelled since, the answer is dropped.
   */
  async function autoFind(number, mine) {
    const id = String(number || '').trim();
    if (!canEdit || id.length < AUTO_FIND_MIN || mine !== readNo.current) return;
    lastTxn.current = id;
    setTxn(id);
    setAuto({ number: id, state: 'searching' });
    try {
      const r = await api.cartReceiptEmail(cart.id, id, { auto: true, ...mailDates.current });
      if (r.file) onChanged();                       // the email is now on file beside the upload
      if (mine !== readNo.current) return;
      if (!r.found) { setAuto({ number: id, state: 'none' }); return; }
      if (!r.rows?.length) { setAuto({ number: id, state: 'empty', subject: r.email?.subject || '' }); return; }
      // Rows already edited or ticked, or a save on its way: the email waits to be asked for.
      if (touched.current || savingNow.current) { setAuto({ number: id, state: 'ready', email: r }); return; }
      useEmail(id, r);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      if (mine !== readNo.current) return;
      // No mailbox search on this server is not a problem to report: the upload was read as before.
      setAuto(/not configured/i.test(ex.message) ? null : { number: id, state: 'failed' });
    }
  }
  function useEmail(id, r) {
    if (savingNow.current) return;
    const from = { ...shown.current };
    applyEmailReading(r, id);                        // a new read: clears `auto`, so it is set after
    setAuto({ number: id, state: 'used', from });
  }
  function useUploadInstead() {
    const a = auto;
    if (!a?.from || held) return;
    newRead();
    setEmailHit(null); setErr('');
    setRows(a.from.rows); setStatedTotal(a.from.statedTotal); setSubtotal(a.from.subtotal); setTax(a.from.tax);
    setNote(a.from.note); setReadSaid(a.from.readSaid);
    setAuto({ number: a.number, state: 'kept' });
  }
  // The number last searched for: typing it again (or leaving the field twice) searches once.
  const lastTxn = useRef('');
  const finding = useRef(false);   // a typed search is out: leaving the field and pressing the button are one search
  async function readFormat(parsed) {
    const mine = newRead();
    const keyed = parsed.rows.map((r, i) => ({ ...r, fk: `${mine}:${i}` }));
    setRows(unchecked(keyed));
    setSubtotal(parsed.subtotal != null ? String(parsed.subtotal) : '');
    setTax(parsed.tax != null ? String(parsed.tax) : '');
    setStatedTotal(parsed.statedTotal != null ? String(parsed.statedTotal) : '');
    // Everything that was pasted and is NOT in the table is said: lines that could not be used,
    // lines past the cap, and what the receipt's own NOTE says is missing.
    const said = [
      parsed.unread.length ? `${parsed.unread.length} line${parsed.unread.length === 1 ? ' was' : 's were'} left out (no usable price or quantity, or nothing naming the shoe): ${parsed.unread[0]}${parsed.unread.length > 1 ? ' …' : ''}` : '',
      parsed.skipped ? `Only the first ${parsed.rows.length} ITEM lines were read — ${parsed.skipped} more ${parsed.skipped === 1 ? 'was' : 'were'} left out. A receipt is saved with ${parsed.rows.length} lines at most, so this one cannot be saved complete from here: tell an admin before saving.` : '',
      ...parsed.notes.map((n) => `The receipt’s own note: ${n}`),
    ].filter(Boolean).join(' ');
    if (!keyed.length) { setRows(null); setErr(`No ITEM line could be read. ${said}`.trim()); return; }
    setReadSaid(said);
    // Only the figures the receipt printed are checked: an absent tax is unknown, not $0.00.
    const given = (v) => (v == null ? undefined : v);
    const say = (list) => setNote(receiptCheckSentence(checkReceiptRead({ rows: list, subtotal: given(parsed.subtotal), tax: given(parsed.tax), statedTotal: given(parsed.statedTotal), itemsSold: given(parsed.itemsSold) })));
    say(keyed);
    setErr('');
    if (!keyed.some((r) => r.upc && !r.sku)) { autoFind(parsed.orderNumber, mine); return; }
    setLooking(true);
    try {
      const r = await api.cartReceiptUpcs(cart.id, keyed.map(({ fk, ok, ...row }) => row));
      if (mine !== readNo.current || r.rows?.length !== keyed.length) return;      // cancelled, or another read, since
      // The table was locked, so its rows are the rows that were sent. Each line that was looked up
      // takes the whole answer for it: the style code, the size the UPC names (it was checked against
      // a printed one, and carries the W / Y / C), and the note. Lines that were not looked up are
      // not touched at all.
      const after = keyed.map((row, i) => {
        const hit = r.rows[i];
        if (!(row.upc && !row.sku) || !hit) return row;
        return { ...row, sku: hit.sku || '', size: hit.size || row.size || '', note: hit.note };
      });
      setRows(unchecked(after)); say(after);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      // Said on the reading's own line: it is about THESE rows (why their style codes are blank and
      // what to do), and must outlast any other message for as long as they are on screen.
      if (mine === readNo.current) setReadSaid(`${said} The UPCs could not be looked up (${ex.message}). The lines are below with their prices: type each style code and size, or Cancel and read it again.`.trim());
    } finally { if (mine === readNo.current) setLooking(false); }
    // After the style codes are in: the table is unlocked, and the email (if there is one) may replace it.
    autoFind(parsed.orderNumber, mine);
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (held) return;             // the review is locked (style codes on their way, or being saved)
    setBusy('upload'); setErr(''); setProgress(0);
    try {
      // Store the evidence FIRST. If the reading then fails — a scanned PDF with no text
      // layer, OCR that returns mush — the receipt is still on the record, which is the
      // part that has to survive.
      const { uploadUrl, key } = await api.cartFileSign(cart.id, 'receipt', file.type);
      const put = await fetch(uploadUrl, { method: 'PUT', body: file });
      if (!put.ok) throw new Error('The upload did not go through. Try again.');
      const { file: attached } = await api.cartFileAttach({
        cartId: cart.id, kind: 'receipt', key, name: file.name,
        contentType: file.type, sizeBytes: file.size,
      });
      onChanged();

      // Somebody who may attach evidence but not state what it says gets no review
      // table — reading a receipt they cannot commit would leave a filled-in form with
      // no button, which reads as broken rather than as "not your step".
      // The same for a receipt that can no longer be read again: the file is on the record.
      if (!canEdit || (committed.length > 0 && whyNoReread)) return;

      if (file.type === 'application/pdf') {
        // A PDF already carries its text. Reading that beats looking at a picture of it,
        // costs nothing and cannot invent a digit.
        setBusy('pdf');
        const t = await textFromPdf(file);
        setText(t);
        read(t, 'pdf');
      } else if (String(file.type).startsWith('image/')) {
        // A PHOTOGRAPH goes to the vision reader first. Tesseract cannot read one: the
        // receipt that prompted this came out at ~132 DPI of grey-on-grey text and OCR
        // returned nothing at all, while the same image read cleanly here.
        setBusy('ai');
        const done = await aiRead(attached?.id);
        // Fallback, not a dead end — an unconfigured key, a timeout or a refusal drops to
        // the reader that needs no network and no budget, which sometimes still works.
        if (!done) {
          setBusy('ocr');
          const t = await textFromImage(file, setProgress);
          setText(t);
          read(t, 'ocr');
        }
      }
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      // The file may well have landed even though the reading fell over — say so rather
      // than leaving someone re-uploading it.
      setErr(canEdit
        ? `${ex.message} The receipt itself was saved; you can still type the lines in.`
        : `${ex.message} The receipt itself was saved.`);
    } finally { setBusy(''); setProgress(0); }
  }

  /**
   * Read one uploaded receipt with the vision model. Returns true when it produced rows.
   *
   * Its output goes into the SAME editable table the text parser fills. Nothing about
   * the review step relaxes because the reading improved — if anything it tightens, as
   * this reader fails cleanly where tesseract fails visibly, so `check` (the receipt's
   * own arithmetic, run against the rows) is what a person is told before they look.
   */
  async function aiRead(fileId) {
    if (!fileId) return false;
    try {
      const r = await api.cartReceiptRead(cart.id, fileId);
      if (!r.rows?.length) return false;
      const mine = newRead();
      setRows(unchecked(r.rows));
      // The receipt's OWN total, never a sum of what was read — that gap is the whole
      // point of showing both.
      setStatedTotal(r.statedTotal != null ? String(r.statedTotal) : '');
      setSubtotal(r.subtotal != null ? String(r.subtotal) : '');
      setTax(r.tax != null ? String(r.tax) : '');
      setNote(receiptCheckSentence(r.check));
      setErr('');
      // The photo printed its order number: look for the shop's own email by it.
      autoFind(r.orderNumber, mine);
      return true;
    } catch (ex) {
      if (ex.unauthorized) { onSignOut(); return true; }
      return false;   // fall through to tesseract
    }
  }

  /**
   * Find the receipt in the mailbox by its number. The same discipline as `aiRead`: the
   * scenario is a reader, its rows land in the editable table, and the check against the
   * receipt's own totals is said out loud. Two answers are not rows and are handled here
   * rather than shown as an empty table: no email matched, and an email matched that
   * parsed to nothing (an unrelated mail containing the same digits).
   */
  async function findInEmail(value = txn) {
    const id = String(value || '').trim();
    if (!id || held || finding.current) return;
    lastTxn.current = id; finding.current = true;
    setBusy('email'); setErr(''); setNote(''); setEmailHit(null);
    try {
      const r = await api.cartReceiptEmail(cart.id, id, mailDates.current);
      if (!r.found) { setErr(r.error || 'No email with that number.'); return; }
      applyEmailReading(r, id);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      setErr(ex.message);
    } finally { finding.current = false; setBusy(''); }
  }

  // The email already filed on the request: no number to type, no mailbox search.
  async function readFiled(f) {
    if (held) return;
    setBusy('filed'); setErr(''); setNote(''); setEmailHit(null);
    try {
      const r = await api.cartReceiptEmailFile(cart.id, f.id);
      applyEmailReading(r, r.transactionId || f.name);
    } catch (ex) {
      if (ex.unauthorized) return onSignOut();
      setErr(ex.message);
    } finally { setBusy(''); }
  }

  function applyEmailReading(r, id) {
      if (!r.rows?.length) {
        // An email with nothing on it replaces NOTHING. A reading already on screen (and a UPC
        // lookup still out for it) is left exactly as it is: it keeps its lock, its rows and
        // its source. Only the message is new.
        const open = rowsNow.current != null;
        if (!open) setEmailHit({ ...r.email, store: r.store, filed: !!r.file, widened: r.widened === true, warnings: r.warnings || [] });
        setErr(`Found an email for ${id}${r.email?.subject ? ` (“${r.email.subject}”)` : ''} but nothing on it read as a purchased item — it may not be the receipt. Check the number, or paste the receipt text instead.${open ? ' The lines on screen are unchanged.' : ''}`);
        if (r.file) onChanged();   // the evidence was still filed; the list should show it
        return;
      }
      // It has lines: it becomes the receipt on screen, whole. Whatever the previous reading said
      // about itself (lines left out, its own NOTE) goes with that reading.
      newRead();
      setErr('');
      setEmailHit({ ...r.email, store: r.store, filed: !!r.file, widened: r.widened === true, warnings: r.warnings || [] });
      setRows(unchecked(r.rows));
      setStatedTotal(r.statedTotal != null ? String(r.statedTotal) : '');
      setSubtotal(r.subtotal != null ? String(r.subtotal) : '');
      setTax(r.tax != null ? String(r.tax) : '');
      // With no printed totals in the payload there is nothing to check against, and
      // "checked" must not be said about a reading that was not.
      setNote(r.statedTotal != null ? receiptCheckSentence(r.check) : '');
      if (r.file) onChanged();
  }

  function editRow(i, patch) { touched.current = true; setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r))); }
  function dropRow(i) { touched.current = true; setRows((rs) => rs.filter((_, j) => j !== i)); }
  function addRow() { touched.current = true; setRows((rs) => [...(rs || []), { sku: '', size: '', qty: 1, unitPrice: null, totalPrice: null, source: 'manual', ok: true }]); }
  // The tick is the person's, so it is explicit: editing a field does not check the row
  // — somebody who fixed the size may not have looked at the price beside it.
  const toggleRow = (i) => { touched.current = true; setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ok: !r.ok } : r))); };
  const uncheckedCount = (rows || []).filter((r) => !r.ok).length;

  async function commit() {
    // Not while style codes are still on their way: a line without one is not sent, and saving
    // now would file the receipt short of the lines the lookup is about to complete.
    if (held) return;
    setSaving(true); setBusy('save'); setErr('');
    try {
      await api.cartSaveReceipt(
        cart.id, rows.filter((r) => String(r.sku || '').trim()), Number(statedTotal),
        // Blank stays blank. Sending 0 for a tax nobody read would record "the shop
        // charged no tax", which is a claim rather than a gap.
        String(subtotal).trim() === '' ? null : Number(subtotal),
        String(tax).trim() === '' ? null : Number(tax),
      );
      // Saved: this reading is over. Nothing still on its way for it (or for anything read since)
      // may reopen the table.
      newRead();
      setRows(null); setRereading(false); setText(''); setSubtotal(''); setTax(''); setEmailHit(null); setTxn('');
      onChanged();
    } catch (ex) { if (ex.unauthorized) return onSignOut(); setErr(ex.message); }
    finally { setSaving(false); setBusy((b) => (b === 'save' ? '' : b)); }
  }

  async function remove(f) {
    setBusy(`rm${f.id}`); setErr('');
    try { await api.cartFileDelete(cart.id, f.id); setConfirming(null); onChanged(); }
    catch (ex) { if (ex.unauthorized) return onSignOut(); setErr(ex.message); }
    finally { setBusy(''); }
  }

  async function download(f) {
    try {
      const { blob, filename } = await api.cartFileDownload(cart.id, f.id, 'receipt');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename || f.name || 'receipt';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (ex) { if (ex.unauthorized) return onSignOut(); setErr(ex.message); }
  }

  return (
    <section className="card bc-receipt">
      <h3 className="bc-h">Receipt</h3>

      <div className="bc-gc-files-h">
        <span className="muted sm">
          {files.length ? `${files.length} file${files.length === 1 ? '' : 's'} on file` : 'No receipt uploaded — this is required.'}
          {!files.length && canUpload && !canEdit && (
            <span className="muted sm"> Attach it here; the desk reads it in.</span>
          )}
        </span>
        {canUpload && (
          <label className="btn sm ghost bc-upload">
            {busy === 'upload' ? 'Uploading…'
              : busy === 'pdf' ? 'Reading the PDF…'
                : busy === 'ai' ? 'Reading the receipt…'
                  : busy === 'ocr' ? `Reading the photo… ${progress}%` : 'Upload receipt'}
            {/* `capture` is deliberately absent: on a phone the file picker still offers
                the camera, and forcing it would stop somebody attaching a PDF the shop
                emailed them — which is the better evidence of the two. */}
            <input type="file" accept="image/*,application/pdf" hidden disabled={held} onChange={upload} />
          </label>
        )}
      </div>
      {['upload', 'ai', 'pdf', 'ocr'].includes(busy) && <ReadProgress stage={busy} percent={busy === 'ocr' ? progress : 0} />}
      {files.length > 0 && (
        <ul className="bc-file-list">
          {files.map((f) => (
            <li key={f.id}>
              <span className="bc-file-name">{f.name || 'receipt'}</span>
              <span className="muted xs">{f.uploaded_by}</span>
              {confirming === f.id ? (
                <>
                  {/* The removal is recorded even though the file is not, and saying so
                      here is what makes the second tap an informed one. */}
                  <span className="muted sm">Remove it? The removal is logged.</span>
                  <button type="button" className="btn sm danger" disabled={busy === `rm${f.id}`}
                    onClick={() => remove(f)}>{busy === `rm${f.id}` ? 'Removing…' : 'Remove'}</button>
                  <button type="button" className="btn sm ghost" onClick={() => setConfirming(null)}>Keep</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn sm ghost" onClick={() => download(f)}>Download</button>
                  {canUpload && (
                    <button type="button" className="btn sm ghost" title="Remove this file"
                      aria-label={`Remove ${f.name || 'receipt'}`}
                      onClick={() => setConfirming(f.id)}>×</button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Already committed — what the receipt says was bought, beside what was approved. */}
      {committed.length > 0 && !rows && (
        <>
          {/* Its own scroll container. A phone is the buyer's only screen, and a table
              that widens the PAGE takes the whole layout with it. */}
          <div className="bc-scroll">
          <table className="table bc-table">
            <thead><tr>{canRemove && <th aria-label="Take off the receipt" />}<th>SKU</th><th>Size</th><th>Qty</th><th>Unit</th><th>Total</th></tr></thead>
            <tbody>
              {committed.map((r) => (
                <tr key={r.id} className={r.matched_line_id ? '' : 'bc-unmatched'}>
                  {canRemove && (
                    <td><input type="checkbox" aria-label={`Take ${r.sku} ${r.size || ''} off the receipt`} checked={ticked.has(r.id)}
                      onChange={() => setTicked((t) => { const n = new Set(t); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                  )}
                  <td>{r.sku}</td><td>{r.size || '—'}</td><td>{r.qty}</td>
                  <td>{money(r.unit_price)}</td><td>{money(r.total_price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <p className="muted sm">
            {cart.receipt_subtotal != null && (
              <>Goods <b>{money(cart.receipt_subtotal)}</b>
                {cart.receipt_tax != null && <> + tax <b>{money(cart.receipt_tax)}</b></>} · </>
            )}
            Receipt total <b>{money(cart.receipt_total)}</b>
            {removed.length > 0 && <> (printed {money(cart.receipt_printed_total)}, {money(cart.receipt_printed_total - cart.receipt_total)} taken off)</>}
            {' '}· cards issued {money(cart.gc_total)} · <b>{money(cart.balance_remaining)}</b> left over.
          </p>
          {diffs.length > 0 && (
            // The whole reason both lists are kept. Approved and bought are different
            // claims, and where they part is a finding for the audit — not something to
            // tidy away by declaring whichever list is neater.
            <div className="bc-diffs">
              <b>What was bought doesn’t match what was approved:</b>
              <ul>
                {diffs.map((d) => (
                  <li key={`${d.sku}|${d.size}`}>
                    {d.sku}{d.size ? ` size ${d.size}` : ''} — approved {d.approved}, on the receipt {d.bought} ({FLAG_LABEL[d.flag]})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {/* Shoes the cashier rang up that aren't ours. */}
          {canRemove && ticked.size > 0 && (
            <div className="bc-receipt-remove">
              <p className="sm">
                Taking <b>{ticked.size}</b> row{ticked.size === 1 ? '' : 's'} off removes <b>{money(preview.removedAmount)}</b> with
                {' '}their share of the tax. The receipt total becomes <b>{money(preview.total)}</b>.
              </p>
              <input className="input" value={removeWhy} maxLength={200} aria-label="Why these shoes are not ours"
                placeholder="Why, e.g. the buyer's own purchase" onChange={(e) => setRemoveWhy(e.target.value)} />
              <button type="button" className="btn sm" disabled={busy === 'remove' || removeWhy.trim().length < 3} onClick={removeTicked}>
                {busy === 'remove' ? 'Removing…' : 'Remove from the receipt'}
              </button>
            </div>
          )}
          {removed.length > 0 && (
            <div className="bc-receipt-removed">
              <b className="sm">Taken off this receipt</b>
              <ul>
                {removed.map((r) => (
                  <li key={r.id} className="sm">
                    {r.sku || r.name}{r.size ? ` size ${r.size}` : ''}{r.qty > 1 ? ` ×${r.qty}` : ''} · {money(r.total_price)}
                    <span className="muted"> · {r.removed_reason} · {r.removed_by}</span>
                    {canRemove && (
                      <button type="button" className="btn sm ghost" disabled={busy === `back${r.id}`} onClick={() => putBack(r.id)}>Put back</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canEdit && !whyNoReread && <button type="button" className="btn sm ghost" onClick={startReread}>Re-read the receipt</button>}
          {canEdit && whyNoReread && <p className="muted sm">{whyNoReread}</p>}
        </>
      )}

      {/* Filed is not read. Finding the email files it straight away, but its lines live on the
          screen until someone ticks and saves them; until then the total is blank and the audit
          waits. So the way back is one tap, and it says why it is there. */}
      {canEdit && ((!committed.length && !rows) || rereading) && filedEmail && (
        <div className="bc-filed-unread">
          {rereading
            ? <p className="muted sm"><b>{filedEmail.name || 'The email'}</b> is on file and can be read again.</p>
            : (
              <p className="bc-till-warn">
                <b>{filedEmail.name || 'The email'}</b> is on file, but its lines have not been saved. The audit needs them.
              </p>
            )}
          <button type="button" className="btn primary" disabled={busy === 'filed' || held} onClick={() => readFiled(filedEmail)}>
            {busy === 'filed' ? 'Reading…' : 'Read this email'}
          </button>
          {busy === 'filed' && <ReadProgress stage="ai" />}
        </div>
      )}

      {canEdit && ((!committed.length && !rows) || rereading) && (
        <div className="bc-paste">
          {/* The number is on the email the shop sent, and so is the receipt — so ask
              for the number. Enter submits; on a phone that is the keyboard's Go. */}
          <form className="bc-email-find" onSubmit={(e) => { e.preventDefault(); findInEmail(); }}>
            <input className="input" value={txn} onChange={(e) => setTxn(e.target.value)}
              // Entered = searched: a pasted number, or one typed and left, is looked up without
              // pressing the button (once per number). Enter and the button still work.
              onPaste={(e) => { const v = (e.clipboardData?.getData('text') || '').trim(); if (!txn.trim() && v.length >= AUTO_FIND_MIN && v.length <= 80 && !/\s/.test(v)) { e.preventDefault(); setTxn(v); findInEmail(v); } }}
              onBlur={() => { const v = txn.trim(); if (v.length >= AUTO_FIND_MIN && v !== lastTxn.current) findInEmail(v); }}
              placeholder="Order / transaction number from the shop’s email"
              autoComplete="off" inputMode="text" maxLength={80} />
            <button type="submit" className="btn" disabled={busy === 'email' || held || txn.trim().length < 4}>
              {busy === 'email' ? 'Searching…' : 'Find it in the email'}
            </button>
          </form>
          <div className="bc-email-dates">
            <span className="muted sm">Look in emails</span>
            <label><span className="muted xs">from</span> <input type="date" className="input" value={mailFrom} max={mailTo || estToday()} onChange={(e) => setMailFrom(e.target.value)} aria-label="Emails from date" /></label>
            <label><span className="muted xs">to</span> <input type="date" className="input" value={mailTo} min={mailFrom || undefined} max={estToday()} onChange={(e) => setMailTo(e.target.value)} aria-label="Emails to date" /></label>
            {(mailFrom || mailTo) && <button type="button" className="btn xs ghost" onClick={() => { setMailFrom(''); setMailTo(''); }}>Any date</button>}
            <span className="muted xs">EST. A shorter range is a quicker search; if nothing is in it, every date is searched.</span>
          </div>
          {busy === 'email' && <ReadProgress stage="email" />}
          <textarea className="input bc-paste-box" rows={6} value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="…or paste the receipt / order email text here" />
          <div className="bc-paste-btns">
            <button type="button" className="btn" disabled={!text.trim() || held} onClick={() => read(text, 'paste')}>Read it</button>
            <button type="button" className="btn ghost" onClick={copyPrompt}>{copied ? 'Copied ✓' : 'Copy the ChatGPT prompt'}</button>
          </div>
          <details className="bc-paste-help">
            <summary>A receipt with no style code on it (only a UPC, or no size)?</summary>
            <p className="muted sm">
              Copy the prompt, give it to ChatGPT with the photo of the receipt, and paste what it answers into the box above.
              It writes one line per item in the shape below; leave empty whatever the receipt does not print. A UPC is looked up here for its style code and size.
            </p>
            <label className="field-label" htmlFor={`bc-prompt-${cart.id}`}>The prompt for ChatGPT (tap inside, select all, copy)</label>
            <textarea id={`bc-prompt-${cart.id}`} className="input bc-paste-prompt" rows={6} readOnly value={RECEIPT_CHATGPT_PROMPT} onFocus={(e) => e.target.select()} />
            <pre className="bc-paste-format">{'ITEM | adidas Samba OG Shoes | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 37.97\nITEM | AIR JORDAN 1 LOW | SKU: 553558-161 | UPC: | SIZE: 10.5 | QTY: 2 | PRICE: 84.99\nSUBTOTAL | 207.95\nTAX | 17.16\nTOTAL | 225.11\nITEMS | 3'}</pre>
          </details>
        </div>
      )}

      {/* The review step, and it is not optional. */}
      {rows && (
        <div className="bc-review">
          {committed.length > 0 && (
            <p className="bc-till-warn">
              Saving replaces the {committed.length} saved row{committed.length === 1 ? '' : 's'} and the {money(cart.receipt_total)} total. Cancel keeps them.
            </p>
          )}
          {auto && (
            <p className={`sm bc-auto-find ${['used', 'ready'].includes(auto.state) ? 'bc-auto-used' : 'muted'}`} role="status">
              {auto.state === 'searching' && <>Order number <b>{auto.number}</b> is printed on this receipt. Looking for the shop’s email in the mailboxes…</>}
              {auto.state === 'used' && (
                <>
                  The shop’s email for order <b>{auto.number}</b> was found, so the lines below come from the email, not from the upload. An email is exact; a photo is a reading.{' '}
                  <button type="button" className="btn xs" disabled={held} onClick={useUploadInstead}>Use the upload’s reading instead</button>
                </>
              )}
              {auto.state === 'ready' && (
                <>
                  The shop’s email for order <b>{auto.number}</b> was found. Your rows are unchanged.{' '}
                  <button type="button" className="btn xs" disabled={held} onClick={() => useEmail(auto.number, auto.email)}>Use the email’s lines instead</button>
                </>
              )}
              {auto.state === 'empty' && <>An email with order number <b>{auto.number}</b> was found{auto.subject ? <> (“{auto.subject}”)</> : null}, but nothing on it read as a purchased item, so it was not used. The lines below are from the upload.</>}
              {auto.state === 'none' && <>Order number <b>{auto.number}</b> is printed on this receipt, but no email for it is in the mailboxes. The lines below are from the upload.</>}
              {auto.state === 'failed' && <>The mailboxes could not be searched for order <b>{auto.number}</b> just now. The lines below are from the upload.</>}
              {auto.state === 'kept' && <>These lines are from the upload. The shop’s email for order <b>{auto.number}</b> is on file as well.</>}
            </p>
          )}
          {emailHit && (
            <p className="muted sm bc-email-hit">
              Read from the email <b>{emailHit.subject || '(no subject)'}</b>
              {emailHit.from ? ` from ${emailHit.from}` : ''}{emailHit.date && !Number.isNaN(new Date(emailHit.date).getTime()) ? ` · ${estDate(emailHit.date)} ${estClock(emailHit.date)} EST` : ''}
              {emailHit.folder && !/all mail/i.test(emailHit.folder) ? ` · in the ${emailHit.folder} folder` : ''}
              {emailHit.filed ? ' · filed as the receipt' : ''}{emailHit.widened ? ' · found OUTSIDE the dates you set' : ''}. If that is not the receipt, cancel and check the number.
            </p>
          )}
          <p className="muted sm">
            Check every row against the receipt and tick it — this is what the money gets reconciled against.
            {uncheckedCount > 0 && <> <b className="bc-pending-count">{uncheckedCount} of {rows.length} still to check.</b></>}
          </p>
          {looking && <ReadProgress stage="upc" />}
          <fieldset className="bc-review-lock" disabled={looking} aria-busy={looking}>
          <div className="bc-scroll">
          <table className="table bc-table bc-review-table">
            <thead><tr><th /><th>SKU</th><th>Size</th><th>Qty</th><th>Unit</th><th>Total</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={r.ok ? 'bc-row-ok' : 'bc-row-pending'}>
                  <td>
                    <button type="button" className={`btn sm bc-row-tick ${r.ok ? 'ok' : ''}`} aria-pressed={!!r.ok}
                      title={r.ok ? 'Checked — click to un-check' : 'I have checked this row against the receipt'}
                      onClick={() => toggleRow(i)}>{r.ok ? '✓' : '○'}</button>
                  </td>
                  <td>
                    <input className="input sm" value={r.sku || ''} onChange={(e) => editRow(i, { sku: e.target.value.toUpperCase() })} />
                    {/* Why a person must look at this row — a UPC that failed its check digit,
                        named a different size, or was repaired from the second reading. */}
                    {r.note && <div className="bc-row-note">{r.note}</div>}
                    {/* What the receipt calls it: all a person has to go on when a line has no code yet. */}
                    {r.fk && r.name && <div className="muted xs bc-row-name">{r.name}</div>}
                    {!r.note && r.upc && <div className="muted xs">UPC {r.upc}</div>}
                  </td>
                  <td><input className="input sm bc-w-sm" value={r.size || ''} onChange={(e) => editRow(i, { size: e.target.value })} /></td>
                  <td><input className="input sm bc-w-sm" type="number" min="1" value={r.qty} onChange={(e) => editRow(i, { qty: Number(e.target.value) || 1 })} /></td>
                  <td><input className="input sm bc-w-md" value={r.unitPrice ?? ''} onChange={(e) => editRow(i, { unitPrice: Number(e.target.value) || null })} /></td>
                  <td><input className="input sm bc-w-md" value={r.totalPrice ?? ''} onChange={(e) => editRow(i, { totalPrice: Number(e.target.value) || null })} /></td>
                  <td><button type="button" className="btn sm ghost" onClick={() => dropRow(i)} aria-label="Remove row">×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          </fieldset>
          <div className="bc-review-foot">
            <button type="button" className="btn sm ghost" disabled={looking} onClick={addRow}>Add a row</button>
            {/* The receipt's three figures, in the order it prints them. It used to ask
                for the total alone and then GUESS at the difference — "usually the tax"
                — beside whatever gap it found. A reader that returns the printed
                subtotal and tax turns that guess into something checkable. */}
            <div className="bc-totals">
              <label className="bc-total">
                <span className="field-label">Goods (subtotal)</span>
                <PriceInput value={subtotal} onChange={(e) => setSubtotal(e.target.value)} />
              </label>
              <span className="bc-total-op">+</span>
              <label className="bc-total">
                <span className="field-label">Tax</span>
                <PriceInput value={tax} onChange={(e) => setTax(e.target.value)} />
              </label>
              <span className="bc-total-op">=</span>
              <label className="bc-total strong">
                <span className="field-label">Total charged</span>
                <PriceInput value={statedTotal} onChange={(e) => setStatedTotal(e.target.value)} />
              </label>
            </div>
            <div className="bc-totals-check">
              <span className={rowsMatch ? 'bc-covered' : 'muted'}>
                The rows add up to {money(rowsTotal)}
                {subN != null
                  ? (rowsMatch ? ' — matching the subtotal.' : ` — ${money(Math.abs(subN - rowsTotal))} off the subtotal.`)
                  : ''}
              </span>
              {/* Arithmetic, not a guess. Only shown when all three are present: a
                  receipt with no tax line has nothing to disagree about. */}
              {subN != null && taxN != null && totalN != null && (
                <span className={sumsUp ? 'bc-covered' : 'bc-short'}>
                  {sumsUp
                    ? `${money(subN)} + ${money(taxN)} = ${money(totalN)} ✓`
                    : `${money(subN)} + ${money(taxN)} is ${money(subN + taxN)}, not ${money(totalN)} — one of the three is misread.`}
                </span>
              )}
            </div>
            <button type="button" className="btn primary" disabled={saving || looking || !rows.length || !(Number(statedTotal) > 0) || uncheckedCount > 0} onClick={commit}
              title={uncheckedCount > 0 ? `Tick the ${uncheckedCount} unchecked row${uncheckedCount === 1 ? '' : 's'} first` : undefined}>
              {saving ? 'Saving…' : uncheckedCount > 0 ? `Check ${uncheckedCount} more row${uncheckedCount === 1 ? '' : 's'} to save` : 'Save these lines'}
            </button>
            <button type="button" className="btn ghost" onClick={() => { newRead(); setRows(null); setRereading(false); setEmailHit(null); setErr(''); setNote(''); }}>Cancel</button>
          </div>
        </div>
      )}

      {/* What the receipt's own figures say about the reading. Rendered separately from
          the error: "the lines add up to the printed subtotal" is not a failure, and
          burying it in the same grey as everything else wastes the one sentence that
          tells a reviewer how hard to look. */}
      {note && <p className={`bc-read-note ${/does not|gap|but the receipt|missing/i.test(note) ? 'bad' : 'ok'}`}>{note}</p>}
      {readSaid && rows && <div className="error mt bc-read-said" role="status">{readSaid}</div>}
      {err && <div className="error mt">{err}</div>}
    </section>
  );
}
